'use client';

import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { MessageCircle, Send, Plus, Trash2, AlertCircle, CheckCircle2, Copy, ShieldAlert } from 'lucide-react';
import { useStore } from '@/lib/store';
import { Card, CardHead, Badge, Button, inputCls } from '@/components/kit';
import { formatIstDateTime } from '@/lib/callAnalytics';

export function WhatsAppSettingsPanel() {
  const store = useStore();
  const { state } = store;
  const leads = state.leads || [];

  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);

  const [leadId, setLeadId] = useState('');
  const [phone, setPhone] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [variable1, setVariable1] = useState('');
  const [customText, setCustomText] = useState('');

  const [newTplName, setNewTplName] = useState('');
  const [newTplCategory, setNewTplCategory] = useState<'UTILITY' | 'MARKETING'>('UTILITY');
  const [newTplBody, setNewTplBody] = useState('');

  const loadStatus = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/integrations/whatsapp/status', { cache: 'no-store' });
      const data = await res.json();
      setStatus(data);
      if (!templateName && data?.templates?.length > 0) {
        setTemplateName(data.templates[0].name);
      }
    } catch {
      toast.error('Failed to load WhatsApp Business status');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/integrations/whatsapp/webhook`
      : '/api/integrations/whatsapp/webhook';

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    try {
      const res = await fetch('/api/integrations/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leadId: leadId || undefined,
          phone,
          templateName: templateName || undefined,
          variables: variable1 ? [variable1] : undefined,
          customText: !templateName ? customText : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to send WhatsApp message');
      toast.success('WhatsApp message sent', {
        description: `Status: ${data.message?.status || 'sent'}`,
      });
      await loadStatus();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSending(false);
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/integrations/whatsapp/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_template',
          name: newTplName,
          category: newTplCategory,
          body: newTplBody,
          status: 'Draft',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save template');
      toast.success('WhatsApp template draft saved');
      setNewTplName('');
      setNewTplBody('');
      await loadStatus();
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    const res = await fetch('/api/integrations/whatsapp/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete_template', id }),
    });
    if (res.ok) {
      toast.success('Template deleted');
      void loadStatus();
    }
  };

  const templates = status?.templates || [];
  const messages = status?.messages || [];

  return (
    <div className="space-y-4" data-testid="whatsapp-integration-panel">
      <Card variant="clean" className="p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center">
              <MessageCircle className="w-5 h-5" />
            </span>
            <div>
              <h3 className="text-base font-semibold text-[#1C2433]">Meta WhatsApp Business Cloud API</h3>
              <p className="text-xs text-[#778196]">
                Official Business Number: <strong>{status?.officialNumber || '+91 93262 44864'}</strong> · Client retains full Meta Business Portfolio ownership.
              </p>
            </div>
          </div>
          {loading ? (
            <Badge tone="neutral">Checking…</Badge>
          ) : (
            <Badge tone={status?.configured ? 'success' : 'danger'} data-testid="whatsapp-status-badge">
              {status?.statusLabel || 'Credentials Pending'}
            </Badge>
          )}
        </div>

        {!loading && !status?.configured && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
            <p className="font-semibold flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4 text-amber-600" />
              Meta Cloud API Credentials Pending
            </p>
            <p>
              Missing server environment variables:{' '}
              <code className="font-mono bg-amber-100 px-1 rounded">
                {(status?.missingEnv || ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID']).join(', ')}
              </code>
              . Optional: <code className="font-mono bg-amber-100 px-1 rounded">WHATSAPP_WABA_ID</code>,{' '}
              <code className="font-mono bg-amber-100 px-1 rounded">WHATSAPP_VERIFY_TOKEN</code>.
            </p>
            <p className="text-[11px] text-amber-800">
              No automated WhatsApp messages are sent without an explicit authorised employee click. Opt-out / DNC checks are enforced server-side.
            </p>
          </div>
        )}

        {!loading && status?.configured && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>Meta WhatsApp Cloud API credentials configured for {status.officialNumber}.</span>
          </div>
        )}

        <div>
          <label className="text-[11px] text-[#778196] block mb-1">Meta Webhook Callback URL (for Sent / Delivered / Read / Failed &amp; STOP opt-outs)</label>
          <div className="flex gap-2">
            <input readOnly className={`${inputCls} font-mono text-xs`} value={webhookUrl} />
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                navigator.clipboard?.writeText(webhookUrl);
                toast.success('Webhook URL copied');
              }}
            >
              <Copy className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      </Card>

      <div className="grid lg:grid-cols-2 gap-4">
        <Card variant="clean">
          <CardHead title="Send Follow-Up Message" sub="Manual employee action · Respects DNC & opt-out status" />
          <form onSubmit={handleSend} className="px-5 pb-5 space-y-3 text-xs">
            <div>
              <label className="block font-medium text-[#1C2433] mb-1">Lead</label>
              <select
                className={inputCls}
                value={leadId}
                onChange={(e) => {
                  const id = e.target.value;
                  const lead = leads.find((l: any) => l.id === id);
                  setLeadId(id);
                  if (lead?.phone) setPhone(lead.phone);
                  if (lead?.name) setVariable1(lead.name);
                }}
              >
                <option value="">Select Lead…</option>
                {leads.slice(0, 200).map((l: any) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.phone}) {l.dnc || l.status === 'Do Not Call' ? '[DNC]' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-[#1C2433] mb-1">Recipient Phone</label>
              <input
                required
                className={inputCls}
                placeholder="+91 98XXXXXXXX"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </div>
            <div>
              <label className="block font-medium text-[#1C2433] mb-1">Template (for outside 24h window)</label>
              <select
                className={inputCls}
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
              >
                <option value="">Free-form 24h session text</option>
                {templates.map((t: any) => (
                  <option key={t.id} value={t.name}>
                    {t.name} ({t.status})
                  </option>
                ))}
              </select>
            </div>
            {templateName ? (
              <div>
                <label className="block font-medium text-[#1C2433] mb-1">Template Variable {'{{1}}'} (Lead Name)</label>
                <input
                  className={inputCls}
                  placeholder="Lead / Parent Name"
                  value={variable1}
                  onChange={(e) => setVariable1(e.target.value)}
                />
              </div>
            ) : (
              <div>
                <label className="block font-medium text-[#1C2433] mb-1">Message Text</label>
                <textarea
                  className={`${inputCls} h-20 py-2`}
                  value={customText}
                  onChange={(e) => setCustomText(e.target.value)}
                />
              </div>
            )}
            <Button type="submit" disabled={sending} data-testid="whatsapp-send-btn">
              <Send className="w-4 h-4" />
              {sending ? 'Sending…' : 'Send WhatsApp Message'}
            </Button>
          </form>
        </Card>

        <Card variant="clean">
          <CardHead title="Template Management" sub="Store client follow-up drafts ready for Meta approval" />
          <div className="px-5 pb-5 space-y-3 text-xs">
            <form onSubmit={handleSaveTemplate} className="space-y-2 p-3 rounded-xl bg-[#F4F6FA] border border-[#E1E5ED]">
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  className={inputCls}
                  placeholder="template_name_snake_case"
                  value={newTplName}
                  onChange={(e) => setNewTplName(e.target.value)}
                />
                <select
                  className={inputCls}
                  value={newTplCategory}
                  onChange={(e) => setNewTplCategory(e.target.value as any)}
                >
                  <option value="UTILITY">Utility</option>
                  <option value="MARKETING">Marketing</option>
                </select>
              </div>
              <textarea
                required
                className={`${inputCls} h-16 py-2`}
                placeholder="Template body (use {{1}} for lead name)…"
                value={newTplBody}
                onChange={(e) => setNewTplBody(e.target.value)}
              />
              <Button type="submit" size="sm" variant="secondary">
                <Plus className="w-3.5 h-3.5" />
                Save Template Draft
              </Button>
            </form>

            <div className="max-h-48 overflow-y-auto divide-y divide-[#E1E5ED]">
              {templates.map((t: any) => (
                <div key={t.id} className="py-2 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-semibold text-[#1C2433]">{t.name}</span>
                      <Badge tone={t.status === 'Approved' ? 'success' : 'warning'}>{t.status}</Badge>
                    </div>
                    <p className="text-[#778196] mt-0.5">{t.body}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteTemplate(t.id)}
                    className="p-1 text-slate-400 hover:text-red-500"
                    title="Delete template"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </Card>
      </div>

      <Card variant="clean">
        <CardHead title="WhatsApp Activity & Delivery History" sub={`${messages.length} message(s) tracked (Sent / Delivered / Read / Failed)`} />
        <div className="px-5 pb-5 overflow-x-auto max-h-64 overflow-y-auto text-xs">
          {messages.length === 0 ? (
            <p className="py-6 text-center text-[#778196]">No WhatsApp messages sent yet.</p>
          ) : (
            <table className="w-full text-left">
              <thead className="text-[10px] uppercase text-[#778196] border-b border-[#E1E5ED]">
                <tr>
                  <th className="py-2 pr-3">Lead / Phone</th>
                  <th className="py-2 pr-3">Template / Content</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Sent By</th>
                  <th className="py-2">Time (IST)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E1E5ED]">
                {messages.map((m: any) => (
                  <tr key={m.id}>
                    <td className="py-2 pr-3 font-medium text-[#1C2433]">
                      {m.leadName || m.phone}
                    </td>
                    <td className="py-2 pr-3 text-[#778196] truncate max-w-xs">{m.body}</td>
                    <td className="py-2 pr-3">
                      <Badge
                        tone={
                          m.status === 'read' || m.status === 'delivered'
                            ? 'success'
                            : m.status === 'failed'
                            ? 'danger'
                            : 'info'
                        }
                      >
                        {m.status}
                      </Badge>
                    </td>
                    <td className="py-2 pr-3">{m.sentBy}</td>
                    <td className="py-2 whitespace-nowrap text-[#778196]">{formatIstDateTime(m.sentAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>
    </div>
  );
}
