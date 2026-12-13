import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public data: any,
  ) {
    super(message);
  }
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);

  get<T>(url: string): Promise<T> {
    return this.wrap(this.http.get<T>(url));
  }
  post<T>(url: string, body: unknown = {}): Promise<T> {
    return this.wrap(this.http.post<T>(url, body));
  }
  put<T>(url: string, body: unknown): Promise<T> {
    return this.wrap(this.http.put<T>(url, body));
  }
  delete<T>(url: string): Promise<T> {
    return this.wrap(this.http.delete<T>(url));
  }

  private async wrap<T>(obs: import('rxjs').Observable<T>): Promise<T> {
    try {
      return await firstValueFrom(obs);
    } catch (e) {
      if (e instanceof HttpErrorResponse) {
        const msg =
          (e.error && typeof e.error === 'object' && e.error.message) ||
          (e.status === 0 ? 'Keine Verbindung zum Server. Bitte Internetverbindung prüfen.' : `Fehler ${e.status}`);
        throw new ApiError(e.status, msg, e.error?.data ?? null);
      }
      throw e;
    }
  }
}
