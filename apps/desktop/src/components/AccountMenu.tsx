import type { ProviderKind } from '@chatmail/core';
import { useEffect, useRef, useState } from 'react';
import { PROVIDERS, type Backend } from '../backend/backend.ts';
import { Avatar, Icon } from './ui.tsx';

/** Bottom of the rail: Sign in (choose Google or Microsoft) in demo mode, or the account with Sign out. */
export function AccountMenu(props: { backend: Backend; onError(message: string): void }) {
  const { backend } = props;
  const [open, setOpen] = useState(false);
  const [signingIn, setSigningIn] = useState<ProviderKind>();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  function signIn(kind: ProviderKind) {
    setOpen(false);
    setSigningIn(kind);
    backend
      .signIn(kind)
      .catch((e: unknown) => props.onError(`Sign-in failed. ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => setSigningIn(undefined));
  }

  const demo = backend.account.demo;
  if (demo && !backend.canSignIn) {
    return (
      <div title={`${backend.account.address} (demo)`}>
        <Avatar person={{ name: '', address: backend.account.address }} size="sm" />
      </div>
    );
  }

  return (
    <div className="account" ref={ref}>
      {demo ? (
        <button
          className="rail__item"
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={!!signingIn}
          title={signingIn ? `Finish signing in with ${PROVIDERS[signingIn].name} in your browser` : 'Sign in'}
          onClick={() => setOpen(!open)}
        >
          <Icon name="plus" size={20} />
          {signingIn ? '…' : 'Sign in'}
        </button>
      ) : (
        <button className="account__avatar" aria-haspopup="menu" aria-expanded={open} aria-label={`Account: ${backend.account.address}`} onClick={() => setOpen(!open)}>
          <Avatar person={{ name: '', address: backend.account.address }} size="sm" />
        </button>
      )}
      {open && (
        <div className="menu menu--rail" role="menu">
          {demo ? (
            <>
              <span className="menu__label">Sign in with</span>
              {backend.signInProviders.map((k) => (
                <button key={k} role="menuitem" className="menu__item" onClick={() => signIn(k)}>
                  {PROVIDERS[k].name}
                  <span className="meta" style={{ marginLeft: 'auto' }}>
                    {k === 'google' ? 'Gmail' : 'Outlook, Microsoft 365'}
                  </span>
                </button>
              ))}
            </>
          ) : (
            <>
              <span className="menu__label">{backend.account.provider ? PROVIDERS[backend.account.provider].name : 'Account'}</span>
              <span className="account__address ellipsis">{backend.account.address}</span>
              <div className="menu__sep" />
              <button
                role="menuitem"
                className="menu__item"
                onClick={() => {
                  setOpen(false);
                  void backend.signOut().catch((e: unknown) => props.onError(`Sign-out failed. ${e instanceof Error ? e.message : String(e)}`));
                }}
              >
                Sign out
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
