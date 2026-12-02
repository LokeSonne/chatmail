import { describe, expect, it } from 'vitest';
import { applyTrim, trimHeuristic } from '../src/trim/heuristics.ts';

const shown = (text: string) => applyTrim(text, trimHeuristic(text).kept);

describe('trimming', () => {
  it('hides Gmail-style quoted history, including a wrapped header line', () => {
    const text = 'Sounds good, Friday works.\n\nOn Tue, 2 Dec 2025 at 10:31, Mara Lindqvist\n<mara@a.dk> wrote:\n> Does Friday work?\n> Mara';
    expect(shown(text)).toBe('Sounds good, Friday works.');
    expect(trimHeuristic(text).hidden.quote).toBe(4);
    expect(trimHeuristic(text).confidence).toBe(0.95);
  });

  it('hides Outlook-style headers and everything below', () => {
    const text = 'Approved.\n\n________________________________\nFrom: Jonas Berg <jonas@n.io>\nSent: Monday, 1 December 2025 09:00\nTo: Me\nSubject: Budget\n\nPlease approve.';
    expect(shown(text)).toBe('Approved.');
  });

  it('hides a Danish quote header', () => {
    expect(shown('Tak!\n\nDen 2. dec. 2025 kl. 10.31 skrev Mara <mara@a.dk>:\n> Hej')).toBe('Tak!');
  });

  it('hides a "-- " signature and mobile signatures', () => {
    expect(shown('See you then.\n\n-- \nErik Holm\nLindqvist Arkitekter')).toBe('See you then.');
    expect(shown('On my way\n\nSent from my iPhone')).toBe('On my way');
  });

  it('hides legal footers', () => {
    const text = 'Invoice attached.\n\nThis email and any attachments are confidential and intended solely for the addressee.\nIf you received this email in error, delete it.';
    expect(shown(text)).toBe('Invoice attached.');
    expect(trimHeuristic(text).hidden.footer).toBe(2);
  });

  it('keeps a sign-off and name but hides contact lines, with lower confidence', () => {
    const text = 'Here is rev 3.\n\nBest,\nMara\nArchitect, Lindqvist Arkitekter\n+45 12 34 56 78\nwww.lindqvist-ark.dk';
    expect(shown(text)).toBe('Here is rev 3.\n\nBest,\nMara');
    expect(trimHeuristic(text).confidence).toBe(0.7);
  });

  it('never hides everything', () => {
    const text = '> just a quote\n> nothing else';
    expect(shown(text)).toBe(text);
  });

  it('keeps inline text between quoted blocks', () => {
    expect(shown('> Can you do Friday?\nYes.\n> And Saturday?\nNo.')).toBe('Yes.\n\nNo.');
  });
});
