import React, { useEffect, useState } from 'react';
import QRCode from 'react-qr-code';
import { supabase } from '../lib/supabaseClient';

export default function SettingsSecurityPanel({ email }: { email: string }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [mfaStatus, setMfaStatus] = useState<'checking' | 'enabled' | 'disabled' | 'unavailable'>('checking');
  const [enrollment, setEnrollment] = useState<{ id: string; uri: string; secret: string } | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaFeedback, setMfaFeedback] = useState('');

  useEffect(() => {
    let live = true;
    void supabase.auth.mfa.listFactors().then(({ data, error }) => {
      if (!live) return;
      if (error) { setMfaStatus('unavailable'); return; }
      const verified = data?.totp?.find(factor => factor.status === 'verified');
      setFactorId(verified?.id || null);
      setMfaStatus(verified ? 'enabled' : 'disabled');
    }).catch(() => { if (live) setMfaStatus('unavailable'); });
    return () => { live = false; };
  }, []);

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setPasswordFeedback(null);
    if (!email) return setPasswordFeedback({ tone: 'error', text: 'Your account email is unavailable. Sign in again and retry.' });
    if (newPassword.length < 8) return setPasswordFeedback({ tone: 'error', text: 'Use at least 8 characters for your new password.' });
    if (newPassword !== confirmPassword) return setPasswordFeedback({ tone: 'error', text: 'The new passwords do not match.' });
    setSavingPassword(true);
    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({ email, password: currentPassword });
      if (signInError) throw new Error('Your current password is incorrect.');
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
      setPasswordFeedback({ tone: 'success', text: 'Your password was changed.' });
    } catch {
      setPasswordFeedback({ tone: 'error', text: 'The password could not be changed. Check your current password and connection, then retry.' });
    } finally { setSavingPassword(false); }
  };

  const startMfa = async () => {
    setMfaBusy(true); setMfaFeedback('');
    try {
      const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Kongila authenticator' });
      if (error) throw error;
      const totp = data?.totp;
      if (!data?.id || !totp?.uri || !totp?.secret) throw new Error('The authenticator setup could not be prepared.');
      setEnrollment({ id: data.id, uri: totp.uri, secret: totp.secret });
    } catch { setMfaFeedback('Authenticator setup is unavailable. Please retry.'); }
    finally { setMfaBusy(false); }
  };

  const verifyMfa = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!enrollment || !/^\d{6}$/.test(mfaCode)) { setMfaFeedback('Enter the six-digit code from your authenticator app.'); return; }
    setMfaBusy(true); setMfaFeedback('');
    try {
      const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({ factorId: enrollment.id });
      if (challengeError) throw challengeError;
      const { error } = await supabase.auth.mfa.verify({ factorId: enrollment.id, challengeId: challenge.id, code: mfaCode });
      if (error) throw error;
      setFactorId(enrollment.id); setMfaStatus('enabled'); setEnrollment(null); setMfaCode(''); setMfaFeedback('Two-factor authentication is enabled for this account.');
    } catch { setMfaFeedback('The code could not be verified. Check it and retry.'); }
    finally { setMfaBusy(false); }
  };

  const disableMfa = async () => {
    if (!factorId || !window.confirm('Disable authenticator-based two-factor authentication for this account?')) return;
    setMfaBusy(true); setMfaFeedback('');
    try {
      const { error } = await supabase.auth.mfa.unenroll({ factorId });
      if (error) throw error;
      setFactorId(null); setMfaStatus('disabled'); setMfaFeedback('Two-factor authentication was disabled.');
    } catch { setMfaFeedback('Two-factor authentication could not be disabled. Please retry.'); }
    finally { setMfaBusy(false); }
  };

  return <div className="settings-section-stack">
    <section className="settings-surface"><header className="settings-section-heading"><div><span className="settings-eyebrow">ACCOUNT ACCESS</span><h2>Password</h2><p>Verify your current password before choosing a new one.</p></div></header>
      <form className="settings-password-form" onSubmit={changePassword}>
        <label>Current password<div className="settings-password-input"><input required autoComplete="current-password" type={showPassword ? 'text' : 'password'} value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} /><button type="button" onClick={() => setShowPassword(v => !v)}>{showPassword ? 'Hide' : 'Show'}</button></div></label>
        <label>New password<div className="settings-password-input"><input required autoComplete="new-password" minLength={8} type={showPassword ? 'text' : 'password'} value={newPassword} onChange={e => setNewPassword(e.target.value)} /><button type="button" onClick={() => setShowPassword(v => !v)}>{showPassword ? 'Hide' : 'Show'}</button></div></label>
        <label>Confirm new password<input required autoComplete="new-password" minLength={8} type={showPassword ? 'text' : 'password'} value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} /></label>
        <p className="settings-field-help">Use at least 8 characters. Choose a password you do not use elsewhere.</p>
        <div className="settings-form-actions"><button className="settings-primary-button" type="submit" disabled={savingPassword}>{savingPassword ? 'Changing password…' : 'Change password'}</button></div>
        {passwordFeedback && <p className={`settings-feedback is-${passwordFeedback.tone}`} role={passwordFeedback.tone === 'error' ? 'alert' : 'status'}>{passwordFeedback.text}</p>}
      </form>
    </section>
    <section className="settings-surface"><header className="settings-section-heading"><div><span className="settings-eyebrow">EXTRA PROTECTION</span><h2>Two-factor authentication</h2><p>Use a time-based code from an authenticator app when signing in.</p></div><span className={`settings-state-pill ${mfaStatus === 'enabled' ? 'is-enabled' : ''}`}>{mfaStatus === 'checking' ? 'Checking status…' : mfaStatus === 'unavailable' ? 'Status unavailable' : mfaStatus === 'enabled' ? 'Enabled' : 'Not enabled'}</span></header>
      {mfaStatus === 'disabled' && !enrollment && <button className="settings-secondary-button" type="button" disabled={mfaBusy} onClick={startMfa}>{mfaBusy ? 'Preparing setup…' : 'Set up authenticator'}</button>}
      {enrollment && <form className="settings-mfa-setup" onSubmit={verifyMfa}><div className="settings-mfa-qr"><QRCode value={enrollment.uri} size={150} /></div><div><h3>Scan with your authenticator</h3><p>Scan this code, then enter the current six-digit code to verify setup.</p><label>Verification code<input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={mfaCode} onChange={e => setMfaCode(e.target.value.replace(/\D/g, ''))} /></label><p className="settings-secret-copy">Manual setup key: <code>{enrollment.secret}</code></p><div className="settings-form-actions"><button className="settings-primary-button" disabled={mfaBusy}>{mfaBusy ? 'Verifying…' : 'Verify and enable'}</button><button className="settings-secondary-button" type="button" disabled={mfaBusy} onClick={() => setEnrollment(null)}>Cancel</button></div></div></form>}
      {mfaStatus === 'enabled' && factorId && <button className="settings-danger-button" type="button" disabled={mfaBusy} onClick={disableMfa}>{mfaBusy ? 'Updating…' : 'Disable two-factor authentication'}</button>}
      {mfaFeedback && <p className="settings-feedback" role="status">{mfaFeedback}</p>}
    </section>
  </div>;
}
