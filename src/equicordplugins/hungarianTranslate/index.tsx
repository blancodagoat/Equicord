/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { ChatBarButton, ChatBarButtonFactory } from "@api/ChatButtons";
import { definePluginSettings } from "@api/Settings";
import { classNameFactory } from "@utils/css";
import definePlugin, { OptionType } from "@utils/types";
import { Message } from "@vencord/discord-types";
import { Parser, showToast, useEffect, useState } from "@webpack/common";

import { isLang, isTranslatable, translateMessage } from "./translate";

const cl = classNameFactory("vc-hutr-");

const settings = definePluginSettings({
    translateIncoming: {
        type: OptionType.BOOLEAN,
        description: "Idegen nyelvű üzenetek alá magyar fordítás kerül",
        default: true
    },
    translateOutgoing: {
        type: OptionType.BOOLEAN,
        description: "A magyarul írt üzeneteid angolul mennek el (a chat melletti EN/HU gombbal is állítható)",
        default: true
    },
    fontSize: {
        type: OptionType.SLIDER,
        description: "A fordítás betűmérete",
        markers: [16, 18, 20, 22, 24, 26, 28, 32],
        default: 22,
        stickToMarkers: true
    }
});

const langNames = new Intl.DisplayNames(["hu"], { type: "language" });
function languageName(code: string) {
    try {
        return langNames.of(code) ?? code;
    } catch {
        return code;
    }
}

// ---------- incoming: show a Hungarian translation under each foreign message ----------

interface Incoming { text: string; source: string; }

// key -> translation, or null when the message needs none
const cache = new Map<string, Incoming | null>();
const pending = new Map<string, Promise<Incoming | null>>();

let active = 0;
const queue: (() => void)[] = [];
const MAX_PARALLEL = 3;

function limited<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        const run = () => {
            active++;
            fn().then(resolve, reject).finally(() => {
                active--;
                queue.shift()?.();
            });
        };
        if (active < MAX_PARALLEL) run();
        else queue.push(run);
    });
}

function getIncoming(key: string, text: string): Promise<Incoming | null> {
    if (cache.has(key)) return Promise.resolve(cache.get(key)!);
    const existing = pending.get(key);
    if (existing) return existing;

    const p = limited(() => translateMessage(text, "hu"))
        .then(res => {
            const value = !isLang(res.source, "hu") && res.text.trim() !== text.trim() ? res : null;
            cache.set(key, value);
            return value;
        })
        .catch(e => {
            console.error("[HungarianTranslate]", e);
            return null; // not cached: tried again next time the message renders
        })
        .finally(() => pending.delete(key));

    pending.set(key, p);
    return p;
}

function Translation({ message }: { message: Message; }) {
    const { translateIncoming, fontSize } = settings.use(["translateIncoming", "fontSize"]);
    const text = message.content ?? "";
    const key = message.id + ":" + text;
    const [result, setResult] = useState<Incoming | null>(cache.get(key) ?? null);

    useEffect(() => {
        if (!translateIncoming) return;
        if ((message as any).vencordEmbeddedBy) return;
        if (!isTranslatable(text)) return;

        let alive = true;
        getIncoming(key, text).then(r => alive && setResult(r));
        return () => { alive = false; };
    }, [key, translateIncoming]);

    if (!translateIncoming || !result) return null;

    return (
        <div className={cl("box")} style={{ fontSize }}>
            <div className={cl("text")}>{Parser.parse(result.text, true, { channelId: message.channel_id })}</div>
            <div className={cl("label")}>Fordítás {languageName(result.source)} nyelvből</div>
        </div>
    );
}

// ---------- outgoing: Hungarian in, English out ----------

async function toEnglish(content: string): Promise<string> {
    if (!settings.store.translateOutgoing || !isTranslatable(content)) return content;
    try {
        const res = await translateMessage(content, "en");
        if (isLang(res.source, "en")) return content;
        return res.text;
    } catch (e) {
        console.error("[HungarianTranslate]", e);
        showToast({ text: "A fordítás nem sikerült, az üzenet magyarul ment el.", variant: "critical" });
        return content;
    }
}

const ToggleButton: ChatBarButtonFactory = ({ isMainChat }) => {
    const { translateOutgoing } = settings.use(["translateOutgoing"]);
    if (!isMainChat) return null;

    return (
        <ChatBarButton
            tooltip={translateOutgoing
                ? "Az üzeneteid angolul mennek el. Kattints, hogy magyarul menjenek."
                : "Az üzeneteid magyarul mennek el. Kattints, hogy angolul menjenek."}
            onClick={() => { settings.store.translateOutgoing = !translateOutgoing; }}
        >
            <span className={cl("toggle", translateOutgoing ? "toggle-on" : "toggle-off")}>
                {translateOutgoing ? "EN" : "HU"}
            </span>
        </ChatBarButton>
    );
};

const ToggleIcon = () => <span className={cl("toggle")}>EN</span>;

export default definePlugin({
    name: "HungarianTranslate",
    description: "Idegen nyelvű üzenetek alá nagy betűs magyar fordítást tesz, a magyarul írt üzeneteket pedig angolul küldi el.",
    authors: [{ name: "blanco", id: 0n }],
    enabledByDefault: true,
    settings,

    renderMessageAccessory: props => <Translation message={props.message} />,

    chatBarButton: {
        icon: ToggleIcon,
        render: ToggleButton
    },

    async onBeforeMessageSend(_, message) {
        if (message.content) message.content = await toEnglish(message.content);
    },

    async onBeforeMessageEdit(_, __, message) {
        if (message.content) message.content = await toEnglish(message.content);
    },

    stop() {
        cache.clear();
    }
});
