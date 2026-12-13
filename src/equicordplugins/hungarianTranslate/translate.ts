/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Pure helpers, no Discord imports, so they can be tested outside the client.

export interface TranslationResult {
    text: string;
    /** language Google detected, e.g. "en", "hu" */
    source: string;
}

// Parts of a message that must reach the other side untouched.
const PROTECTED = new RegExp([
    "```[\\s\\S]*?```", // code blocks
    "`[^`\\n]+`", // inline code
    "<a?:\\w+:\\d+>", // custom emoji
    "<(?:@[!&]?|#)\\d+>", // user, role and channel mentions
    "<t:\\d+(?::[tTdDfFR])?>", // timestamps
    "<\\/[\\w -]+:\\d+>", // slash command mentions
    "<?https?:\\/\\/[^\\s>]+>?", // links
    "@everyone|@here",
].join("|"), "g");

export interface Segment {
    text: string;
    keep: boolean;
}

export function splitProtected(text: string): Segment[] {
    const out: Segment[] = [];
    let last = 0;
    for (const m of text.matchAll(PROTECTED)) {
        if (m.index! > last) out.push({ text: text.slice(last, m.index), keep: false });
        out.push({ text: m[0], keep: true });
        last = m.index! + m[0].length;
    }
    if (last < text.length) out.push({ text: text.slice(last), keep: false });
    return out;
}

const hasLetters = (s: string) => /\p{L}/u.test(s);

/** true when nothing in the message is worth translating (only emoji, links, mentions...) */
export function isTranslatable(text: string, minLetters = 2) {
    const letters = splitProtected(text)
        .filter(s => !s.keep)
        .map(s => s.text.match(/\p{L}/gu)?.length ?? 0)
        .reduce((a, b) => a + b, 0);
    return letters >= minLetters;
}

export async function googleTranslate(text: string, sourceLang: string, targetLang: string): Promise<TranslationResult> {
    const url = "https://translate-pa.googleapis.com/v1/translate?" + new URLSearchParams({
        "params.client": "gtx",
        "dataTypes": "TRANSLATION",
        "key": "AIzaSyDLEeFI5OtFBwYBIoK_jj5m32rZK5CkCXA", // same public key the built-in Translate plugin uses
        "query.sourceLanguage": sourceLang,
        "query.targetLanguage": targetLang,
        "query.text": text,
    });

    const res = await fetch(url);
    if (!res.ok) throw new Error(`Google Translate: ${res.status} ${res.statusText}`);
    const data = await res.json() as { translation: string; sourceLanguage: string; };
    return { text: data.translation, source: (data.sourceLanguage ?? "").toLowerCase() };
}

/**
 * Translates only the plain-text parts of a message, keeping mentions, emoji,
 * links and code as they were. Whitespace around each part is kept too,
 * since Google trims it.
 */
export async function translateMessage(
    text: string,
    targetLang: string,
    translate: typeof googleTranslate = googleTranslate
): Promise<TranslationResult> {
    const segments = splitProtected(text);
    let source = "";
    let longest = -1;

    const parts = await Promise.all(segments.map(async seg => {
        if (seg.keep || !hasLetters(seg.text)) return seg.text;

        const lead = seg.text.match(/^\s*/)![0];
        const trail = seg.text.match(/\s*$/)![0];
        const core = seg.text.trim();

        const res = await translate(core, "auto", targetLang);
        if (core.length > longest) {
            longest = core.length;
            source = res.source;
        }
        return lead + res.text + trail;
    }));

    return { text: parts.join(""), source };
}

export const isLang = (detected: string, lang: string) =>
    detected === lang || detected.startsWith(lang + "-");
