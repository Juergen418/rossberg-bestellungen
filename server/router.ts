import type { Auth } from './auth';
import { forbidden, HttpError } from './http';

export interface Ctx {
  req: Request;
  params: Record<string, string>;
  query: URLSearchParams;
  body: Record<string, unknown>;
  auth: Auth;
}

type Handler = (ctx: Ctx) => Promise<unknown>;

interface Route {
  method: string;
  re: RegExp;
  keys: string[];
  handler: Handler;
  admin: boolean;
}

export class Router {
  private routes: Route[] = [];

  add(method: string, path: string, handler: Handler, opts: { admin?: boolean } = {}): this {
    const keys: string[] = [];
    const re = new RegExp(
      '^' +
        path.replace(/:([a-zA-Z]+)/g, (_, k) => {
          keys.push(k);
          return '([^/]+)';
        }) +
        '/?$',
    );
    this.routes.push({ method, re, keys, handler, admin: !!opts.admin });
    return this;
  }

  match(method: string, path: string): { route: Route; params: Record<string, string> } | null {
    let pathMatched = false;
    for (const route of this.routes) {
      const m = path.match(route.re);
      if (!m) continue;
      pathMatched = true;
      if (route.method !== method) continue;
      const params: Record<string, string> = {};
      route.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      return { route, params };
    }
    if (pathMatched) throw new HttpError(405, 'Methode nicht erlaubt');
    return null;
  }

  async handle(ctx: Omit<Ctx, 'params'>, path: string): Promise<unknown> {
    const found = this.match(ctx.req.method, path);
    if (!found) throw new HttpError(404, 'Unbekannte Adresse');
    if (found.route.admin && ctx.auth.role !== 'admin') throw forbidden();
    return found.route.handler({ ...ctx, params: found.params });
  }
}
