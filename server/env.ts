declare const Netlify: { env: { get(name: string): string | undefined } } | undefined;

export function env(name: string): string | undefined {
  try {
    if (typeof Netlify !== 'undefined' && Netlify?.env) {
      const v = Netlify.env.get(name);
      if (v !== undefined) return v;
    }
  } catch {
    // ausserhalb der Netlify-Laufzeit (Tests)
  }
  return process.env[name];
}

export function adminEmails(): string[] {
  return (env('ADMIN_EMAILS') ?? '')
    .split(/[,;\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}
