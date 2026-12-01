// Administrators sign in with their CEDO staff account (the same username and password as the main website).
import { useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AuthShell, Button, Card, ErrorText, PasswordInput, TextInput } from "../ui";
import * as api from "./adminApi";

export default function AdminSignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState<SupabaseClient | null>(null);   // waiting for the authenticator code
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function finish(client: SupabaseClient) {
    const problem = await api.openAdminSession(client);
    if (problem) { setError(problem); setPending(null); setPassword(""); setCode(""); setBusy(false); return; }
    onSignedIn();
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (pending) {
      setBusy(true);
      const problem = await api.staffCode(pending, code);
      if (problem) { setError(problem); setBusy(false); return; }
      await finish(pending);
      return;
    }
    if (!name.trim() || !password) { setError("Enter your staff username and password."); return; }
    setBusy(true);
    try {
      const step = await api.staffSignIn(name, password);
      if (step.ok === false) { setError(step.error); setBusy(false); return; }
      if (step.needsCode) { setPending(step.client); setBusy(false); return; }
      await finish(step.client);
    } catch {
      setError("Something went wrong while signing in. Please try again.");
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Administrator">
      <Card>
        <form className="space-y-4" onSubmit={e => void submit(e)}>
          {pending ? (
            <TextInput label="Code from your authenticator app" value={code} onChange={setCode} inputMode="numeric" autoComplete="one-time-code" maxLength={6} />
          ) : (
            <>
              <p className="text-[13.5px] text-slate-600">For CEDO staff with the Bridging administrator role. Use your staff account.</p>
              <TextInput label="Staff username or email" value={name} onChange={setName} autoComplete="username" />
              <PasswordInput label="Password" value={password} onChange={setPassword} autoComplete="current-password" />
            </>
          )}
          <ErrorText>{error}</ErrorText>
          <Button type="submit" className="w-full" disabled={busy}>{busy ? "Signing in…" : pending ? "Continue" : "Sign in"}</Button>
          {pending && <Button variant="ghost" className="w-full" onClick={() => { setPending(null); setPassword(""); setCode(""); setError(""); }}>Back</Button>}
        </form>
      </Card>
    </AuthShell>
  );
}
