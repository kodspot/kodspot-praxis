// Cloudflare Turnstile (SECURITY.md section 6) on signing in and on asking for a reset link. The
// bootstrap carries the site key; on the PC it has none, and nothing is shown or sent. The token
// goes to the auth library in the x-captcha-response header, and works once.
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { bootstrapQuery } from './api.ts';

declare global {
  interface Window {
    turnstile?: {
      render: (
        element: HTMLElement,
        options: {
          sitekey: string;
          callback: (token: string) => void;
          'expired-callback': () => void;
          'error-callback': () => void;
        },
      ) => string;
      reset: (widgetId: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

let loading: Promise<void> | undefined;
function loadTurnstile(): Promise<void> {
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.addEventListener('load', () => resolve());
    script.addEventListener('error', () => {
      loading = undefined;
      script.remove();
      reject(new Error('Turnstile did not load'));
    });
    document.head.append(script);
  });
  return loading;
}

/** The widget to show, whether a try may go, and the header to send with it. */
export function useCaptcha() {
  const siteKey = useQuery(bootstrapQuery).data?.captchaSiteKey ?? null;
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | undefined>(undefined);
  const [token, setToken] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!siteKey) return undefined;
    let gone = false;
    void (async () => {
      try {
        await loadTurnstile();
      } catch {
        setFailed(true);
        return;
      }
      if (gone || !box.current || !window.turnstile) return;
      widget.current = window.turnstile.render(box.current, {
        sitekey: siteKey,
        callback: (value) => {
          setFailed(false);
          setToken(value);
        },
        'expired-callback': () => setToken(undefined),
        'error-callback': () => setFailed(true),
      });
    })();
    return () => {
      gone = true;
      if (widget.current) window.turnstile?.remove(widget.current);
      widget.current = undefined;
    };
  }, [siteKey]);
  return {
    element: siteKey ? <div ref={box} className="min-h-16" /> : null,
    ready: !siteKey || token !== undefined,
    failed,
    headers: (): Record<string, string> => (token ? { 'x-captcha-response': token } : {}),
    /** After each try: a token works once, so the widget makes a new one. */
    renew: () => {
      if (!siteKey) return;
      setToken(undefined);
      if (widget.current) window.turnstile?.reset(widget.current);
    },
  };
}

/** What a refused check means to the person. */
export const CAPTCHA_CODES = new Set(['MISSING_RESPONSE', 'VERIFICATION_FAILED']);
