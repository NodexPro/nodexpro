import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL ?? '';
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY ?? '';

export const supabase = createClient(url, anonKey, {
  auth: {
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true,
    lock: async (name, acquireTimeout, fn) => {
      void name;
      void acquireTimeout;
      const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
      if (!locks?.request) return fn();
      return locks.request('nodexpro-supabase-auth', { mode: 'exclusive' }, () => fn());
    },
  },
});
