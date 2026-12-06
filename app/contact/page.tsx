'use client';
import React, { useEffect, useState } from 'react';
import { apiFetch, fetchMe } from '@/lib/api';
import { brand } from '@/lib/brand';
import { Button, Card, Container, Input, Select, Textarea } from '@/components/ui';

// Plan-request topic (owner order 2026-12-06): a user who lost their
// plan (e.g. after an account reset) asks for a restore/upgrade here.
// The upgrade is NEVER automatic — the owner reviews manually.
const PLAN_REQUEST_TOPIC = 'Plan request — restore my plan';

export default function ContactPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [topic, setTopic] = useState('General question');
  const [planRequested, setPlanRequested] = useState<'basic' | 'pro'>('basic');
  const [paymentId, setPaymentId] = useState('');
  const [receiptNo, setReceiptNo] = useState('');
  const [message, setMessage] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [sent, setSent] = useState(false);
  const [sentPlanRequest, setSentPlanRequest] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const isPlanRequest = topic === PLAN_REQUEST_TOPIC;
  // Prefill name / account email from the signed-in session when there
  // is one, so a plan request carries the right account email. Only
  // fills empty fields, never overwrites what the user typed.
  useEffect(() => {
    fetchMe().then((m) => {
      const u = m?.user;
      if (!u) return;
      if (u.email) setEmail((prev) => prev || u.email);
      if (u.display_name) setName((prev) => prev || u.display_name);
    });
  }, []);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || message.trim().length < 10) {
      setError('Please fill in your name, a valid email, and a message of at least 10 characters.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      if (isPlanRequest) {
        // Plan-request body per the 2026-12-06 contract (owner order,
        // backend agent builds the same): no topic, plan_requested is
        // the plan id, and the payment identifiers are TWO explicit
        // optional fields — payment_id (e.g. sub_...) and receipt_no.
        // Both are sent (empty string when the user has none) so the
        // backend always sees the fields.
        await apiFetch('/v1/contact', { method: 'POST', body: { name: name.trim(), email: email.trim(), plan_requested: planRequested, payment_id: paymentId.trim(), receipt_no: receiptNo.trim(), message: message.trim() } });
        setSentPlanRequest(true);
      } else {
        await apiFetch('/v1/contact', { method: 'POST', body: { name, email, topic, message, website: honeypot } });
      }
      setSent(true);
    } catch (err: any) { setError(err?.message || 'Could not send your message.'); }
    finally { setLoading(false); }
  };
  return <Container className="py-10"><div className="mx-auto max-w-2xl">
    <h1 className="text-3xl font-extrabold text-ink">Contact us</h1>
    <p className="mt-2 text-muted">Questions, problems, or feedback — we read every message. You can also email us directly at <a className="font-semibold text-primary" href={`mailto:${brand.supportEmail}`}>{brand.supportEmail}</a>.</p>
    <Card className="mt-6 p-6">
      {sent ? (
        <div>
          <h2 className="text-lg font-bold text-ink">{sentPlanRequest ? 'Request received' : 'Message sent'}</h2>
          <p className="mt-2 text-sm text-muted">{sentPlanRequest
            ? "We received your request — we'll review it and email you. Plan restores are reviewed manually, so please allow some time for a reply."
            : 'Thanks for getting in touch. We usually reply within one business day.'}</p>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Input label="Your name" value={name} onChange={(e) => setName(e.target.value)} />
          <Input label="Account email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Select label="Topic" value={topic} onChange={(e) => setTopic(e.target.value)}>
            <option>General question</option><option>Conversion problem</option><option>Payment or billing</option><option>Account help</option><option>{PLAN_REQUEST_TOPIC}</option><option>Report abuse</option>
          </Select>
          {isPlanRequest && (<>
            <Select label="Plan requested" value={planRequested} onChange={(e) => setPlanRequested(e.target.value as 'basic' | 'pro')}>
              <option value="basic">Basic</option><option value="pro">Pro</option>
            </Select>
            <Input label="Payment / Subscription ID (optional)" placeholder="e.g. sub_1UjMmJFIpg04Nfr3kVGL23DC" value={paymentId} onChange={(e) => setPaymentId(e.target.value)} />
            <Input label="Receipt no. (optional)" placeholder="e.g. QIC-2026-0001" value={receiptNo} onChange={(e) => setReceiptNo(e.target.value)} />
            <p className="-mt-2 text-xs text-muted">Lost your plan after an account reset? Tell us which plan you had — we will verify it and restore it manually. Nothing is upgraded automatically.</p>
          </>)}
          <Textarea label="Message" rows={6} value={message} onChange={(e) => setMessage(e.target.value)} />
          <input type="text" name="website" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" />
          {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
          <Button type="submit" loading={loading}>{isPlanRequest ? 'Send plan request' : 'Send message'}</Button>
        </form>
      )}
    </Card>
  </div>
  </Container>;
}
