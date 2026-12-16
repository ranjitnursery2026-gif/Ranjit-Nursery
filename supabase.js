import { createClient } from '@supabase/supabase-js'

// TODO: Replace these with your actual Supabase Project URL and Anon Key
// You can find these in your Supabase Dashboard -> Settings -> API
const supabaseUrl = 'https://xecbakilbisemcrrdzve.supabase.co'
const supabaseAnonKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhlY2Jha2lsYmlzZW1jcnJkenZlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE2NzU0NzUsImV4cCI6MjA5NzI1MTQ3NX0.Q9Mm6HaGp84nGzRymTsKMyNC86S8tyCQkiehj4cz0K0'

const SUPABASE_TIMEOUT_MS = 3500;

const fetchWithTimeout = async (input, init = {}) => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), SUPABASE_TIMEOUT_MS);

  if (init.signal) {
    if (init.signal.aborted) {
      controller.abort();
    } else {
      init.signal.addEventListener('abort', () => controller.abort(), { once: true });
    }
  }

  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (err) {
    // Convert network/DNS failures into AbortError so supabase-js does not hang in multi-second retry loops
    if (err && err.name !== 'AbortError') {
      throw new DOMException(err.message || 'Supabase request failed', 'AbortError');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
};

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  global: {
    fetch: fetchWithTimeout
  }
})
