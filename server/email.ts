import { env } from './env';

export interface Mail {
  to: string[];
  subject: string;
  text: string;
  replyTo?: string;
}

/** Zuletzt "versendete" Mails im Log-Modus (für Tests). */
export const mailLog: Mail[] = [];

function parseFrom(from: string): { name: string; email: string } {
  const m = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].replace(/^"|"$/g, ''), email: m[2] };
  return { name: from, email: from };
}

/**
 * Versendet eine Mail über den konfigurierten Dienst.
 * EMAIL_MODE: log (Standard, nur protokollieren) | resend | brevo | smtp
 * EMAIL_REDIRECT_TO: wenn gesetzt, gehen alle Mails dorthin (für die Testumgebung).
 * Fehler beim Versand werden protokolliert und brechen den Ablauf nicht ab.
 */
export async function sendMail(mail: Mail): Promise<void> {
  const recipients = [...new Set(mail.to.map((t) => t.trim()).filter(Boolean))];
  if (!recipients.length) return;
  const redirect = env('EMAIL_REDIRECT_TO');
  const to = redirect ? [redirect] : recipients;
  const subject = redirect ? `[TEST an ${recipients.join(', ')}] ${mail.subject}` : mail.subject;
  const mode = (env('EMAIL_MODE') ?? 'log').toLowerCase();
  const from = env('EMAIL_FROM') ?? 'Fischzucht im Rossberg <no-reply@example.com>';
  const out: Mail = { ...mail, to, subject };

  try {
    if (mode === 'resend') {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${env('RESEND_API_KEY') ?? ''}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from, to, subject, text: mail.text, reply_to: mail.replyTo }),
      });
      if (!r.ok) throw new Error(`Resend ${r.status}: ${await r.text()}`);
    } else if (mode === 'brevo') {
      const r = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': env('BREVO_API_KEY') ?? '', 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender: parseFrom(from),
          to: to.map((email) => ({ email })),
          subject,
          textContent: mail.text,
          ...(mail.replyTo ? { replyTo: { email: mail.replyTo } } : {}),
        }),
      });
      if (!r.ok) throw new Error(`Brevo ${r.status}: ${await r.text()}`);
    } else if (mode === 'smtp') {
      const nodemailer = (await import('nodemailer')).default;
      const transport = nodemailer.createTransport({
        host: env('SMTP_HOST'),
        port: Number(env('SMTP_PORT') ?? 587),
        secure: env('SMTP_SECURE') === 'true',
        auth: { user: env('SMTP_USER'), pass: env('SMTP_PASS') },
      });
      await transport.sendMail({ from, to, subject, text: mail.text, replyTo: mail.replyTo });
    } else {
      mailLog.push(out);
      if (mailLog.length > 50) mailLog.shift();
      console.log(`[E-Mail im Log-Modus] an ${to.join(', ')}: ${subject}\n${mail.text}`);
    }
  } catch (e) {
    console.error('E-Mail-Versand fehlgeschlagen', e);
  }
}
