"use client";
import { DropdownMenuItem } from "./ui/dropdown-menu";
import Link from "next/link";
import { Eye, EyeOff } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Logo } from "./identity";

function passwordStrength(value: string, name = "", email = "") {
  if (!value) return 0;
  const lower = value.toLowerCase();
  const predictable =
    /password|qwerty|letmein|welcome|admin|123456|abcdef|iloveyou|ordyn/i.test(
      value,
    ) ||
    /^(.)\1+$|^(.{1,5})\2+$/.test(value) ||
    [name, email.split("@")[0]].some(
      (part) => part.length >= 4 && lower.includes(part.toLowerCase()),
    );
  const variety = [/\p{Ll}/u, /\p{Lu}/u, /\d/, /[^\p{L}\d]/u].filter(
    (pattern) => pattern.test(value),
  ).length;
  if (predictable || value.length < 12 || new Set(lower).size < 6) return 1;
  return (value.length >= 16 && variety >= 2) ||
    (value.length >= 12 && variety >= 3)
    ? 3
    : 2;
}
type Options = {
  action: string;
  title: string;
  google?: boolean;
  password?: boolean;
  sessionId?: string;
  compact?: boolean;
  menu?: boolean;
  invite?: boolean;
  error?: boolean;
  context?: string;
  plan?: string;
};
export function AuthForm({
  action,
  title,
  google,
  password,
  sessionId,
  compact,
  menu,
  invite,
  error,
  context,
  plan,
}: Options) {
  const [shown, setShown] = useState(false);
  const [strength, setStrength] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [setup, setSetup] = useState<{
    totpURI?: string;
    backupCodes: string[];
  }>();
  const signup = action === "signup",
    login = action === "login",
    reset = action === "reset",
    mfa = action === "totp" || action === "backup";
  async function send(command: string, values: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch("/api/auth/" + command, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const result = await response.json();
      const data = result.data;
      if (!response.ok) {
        setNotice(result.error?.message ?? "Please try again.");
        return;
      }
      if (data.backupCodes) {
        setSetup(data);
        return;
      }
      if (data.next) {
        if (command === "onboard") sessionStorage.removeItem("ordyn-intent");
        window.location.assign(data.next);
        return;
      }
      setNotice(data.message);
    } catch {
      setNotice("Unable to connect. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    if (reset && values.password !== values.confirm) {
      setNotice("Passwords must match.");
      return;
    }
    const token = new URLSearchParams(location.hash.slice(1)).get("token");
    if ((action === "verify" || reset) && !token) {
      setNotice("Open the link from your email.");
      return;
    }
    let intent;
    if (action === "onboard") {
      intent = sessionStorage.getItem("ordyn-intent") ?? crypto.randomUUID();
      sessionStorage.setItem("ordyn-intent", intent);
    }
    void send(action, {
      ...values,
      token,
      intent,
      accepted: values.accepted === "on",
      sessionId,
    });
  }
  const form = (
    <>
      {google && (
        <div className="grid gap-3">
          <button
            type="button"
            className="action google-auth"
            disabled={busy}
            onClick={() => void send("google", {})}
          >
            Continue with Google
          </button>
          <div className="auth-divider">OR</div>
        </div>
      )}
      <form
        onSubmit={submit}
        className={signup || login ? "grid gap-3" : "grid gap-4"}
        onInput={
          signup
            ? (event) => {
                const fields = new FormData(event.currentTarget);
                setStrength(
                  passwordStrength(
                    String(fields.get("password") ?? ""),
                    String(fields.get("name") ?? ""),
                    String(fields.get("email") ?? ""),
                  ),
                );
              }
            : undefined
        }
      >
        {signup && (
          <label>
            Full name
            <input
              name="name"
              autoComplete="name"
              minLength={2}
              maxLength={120}
              required
            />
          </label>
        )}
        {(signup || login || action === "forgot" || action === "resend") && (
          <label>
            Email address
            <input name="email" type="email" autoComplete="email" required />
          </label>
        )}
        {(signup || login || password || reset) && (
          <label>
            {reset ? "New password" : "Password"}
            <span className="auth-password">
              <input
                name="password"
                type={(signup || login) && shown ? "text" : "password"}
                minLength={signup || reset ? 12 : 1}
                maxLength={128}
                autoComplete={
                  signup || reset ? "new-password" : "current-password"
                }
                required
              />
              {(signup || login) && (
                <button
                  type="button"
                  className="auth-eye"
                  aria-label={shown ? "Hide password" : "Show password"}
                  onClick={() => setShown(!shown)}
                >
                  {shown ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              )}
            </span>
            {signup && (
              <span
                className="auth-strength"
                data-strength={strength}
                aria-live="polite"
              >
                <span className="auth-segments" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <small>
                  {
                    [
                      "Enter a password",
                      "Weak password",
                      "Medium password",
                      "Strong password",
                    ][strength]
                  }
                </small>
              </span>
            )}
            {(reset || signup) && <small>Use at least 12 characters.</small>}
          </label>
        )}
        {(reset || action === "password") && (
          <label>
            {reset ? "Confirm password" : "New password"}
            <input
              name={reset ? "confirm" : "newPassword"}
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
            />
          </label>
        )}
        {(signup || action === "accept" || action === "consent") && (
          <label>
            <input name="accepted" type="checkbox" required /> I accept the
            local <Link href="/terms">terms</Link> and{" "}
            <Link href="/privacy">privacy notice</Link>.
          </label>
        )}
        {mfa && (
          <label>
            {action === "backup" ? "Recovery code" : "Authenticator code"}
            <input
              name="code"
              autoComplete="one-time-code"
              inputMode={action === "backup" ? "text" : "numeric"}
              required
            />
          </label>
        )}
        {action === "onboard" && (
          <>
            <p>14-day Growth trial · No card required</p>
            <label>
              Organization name
              <input
                name="name"
                autoComplete="organization"
                required
                minLength={2}
              />
            </label>
            <label>
              Workspace slug
              <input
                name="slug"
                required
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                placeholder="your-agency"
              />
            </label>
            <label>
              Time zone
              <select className="control" name="timezone">
                {["UTC", ...Intl.supportedValuesOf("timeZone")].map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            <label>
              Default currency
              <select className="control" name="currency">
                <option>USD</option>
                <option>INR</option>
              </select>
            </label>
          </>
        )}
        {login && (
          <Link className="justify-self-end" href="/forgot-password">
            Forgot password?
          </Link>
        )}
        <button
          disabled={busy || !!setup}
          className={
            compact
              ? "action"
              : signup || login
                ? "action auth-primary"
                : "action solid"
          }
        >
          {title}
        </button>
      </form>
      {busy && <p role="status">Please wait…</p>}
      {notice && <p role="alert">{notice}</p>}
      {setup && (
        <div className="grid gap-3 wrap-anywhere">
          {setup.totpURI && (
            <>
              <p>Enter this setup key in your authenticator for Ordyn.</p>
              <code>{new URL(setup.totpURI).searchParams.get("secret")}</code>
            </>
          )}
          <p>Save these single-use recovery codes securely.</p>
          <pre>{setup.backupCodes.join("\n")}</pre>
          {setup.totpURI && (
            <AuthForm action="totp" title="Verify authenticator" compact />
          )}
        </div>
      )}
    </>
  );
  if (menu)
    return (
      <>
        <DropdownMenuItem
          disabled={busy}
          onSelect={(ev) => {
            ev.preventDefault();
            void send(action, {});
          }}
        >
          {title}
        </DropdownMenuItem>
        {notice && <p role="alert">{notice}</p>}
      </>
    );
  if (compact) return <div className="grid gap-3">{form}</div>;
  return (
    <main className={signup || login ? "entry auth-entry" : "entry"}>
      <Logo />
      <section className="panel">
        <h1 className="page-heading">{title}</h1>
        {error && (
          <p role="alert">
            Sign-in could not be completed. Check your account or sign in with
            your original method.
          </p>
        )}
        {action === "verify" && (
          <Link href="/resend">Request a new verification link</Link>
        )}
        {context && <p>{context}</p>}
        {plan && <p>Plan of interest · {plan}. Your trial uses Growth limits for 14 days without a payment card. No paid plan is selected.</p>}
        {invite && (
          <p>Use your invited email to access the assigned workspace.</p>
        )}
        {signup && !invite && <p>14-day Growth trial · No card required</p>}
        {form}
        {login && (
          <>
            <Link href="/resend">Resend verification</Link>
            <Link href="/signup">Create an account</Link>
          </>
        )}
        {action === "accept" && (
          <AuthForm compact action="dismiss" title="Leave invitation" />
        )}
        {signup ? (
          <p>
            Already have an account? <Link href="/login">Sign in</Link>
          </p>
        ) : (
          !login &&
          action !== "consent" && <Link href="/login">Return to sign in</Link>
        )}
        {mfa && (
          <Link href={action === "backup" ? "/mfa" : "/recovery"}>
            {action === "backup" ? "Use authenticator" : "Use a recovery code"}
          </Link>
        )}
        {(action === "enroll" ||
          action === "onboard" ||
          mfa ||
          action === "accept" ||
          action === "consent") && (
          <AuthForm action="logout" title="Sign out" compact />
        )}
      </section>

    </main>
  );
}
