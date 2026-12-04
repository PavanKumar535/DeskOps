
import { createClient, SupabaseClient } from "@supabase/supabase-js";

export const ATTACHMENT_BUCKET =
  process.env.SUPABASE_BUCKET || "ticket-attachments";

let supabaseClient: SupabaseClient | null = null;

function getSupabaseClient(): SupabaseClient {
  if (supabaseClient) {
    return supabaseClient;
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY;

  if (!supabaseUrl || !supabaseSecretKey) {
    throw Object.assign(
      new Error("Attachment storage is not configured in this environment"),
      { statusCode: 503 }
    );
  }

  supabaseClient = createClient(supabaseUrl, supabaseSecretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  return supabaseClient;
}

export const supabase = {
  get storage() {
    return getSupabaseClient().storage;
  },
};
