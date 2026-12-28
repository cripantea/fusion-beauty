"use client";

import { Clock3, Flower2, Hand, Heart, Smile, Sparkles } from "lucide-react";
import { useState } from "react";

import { cn } from "@/lib/utils";

const CATEGORIES = [
  {
    key: "smile",
    label: "Faccine",
    icon: Smile,
    emojis:
      "😀 😃 😄 😁 😆 😅 🤣 😂 🙂 😉 😊 😇 🥰 😍 🤩 😘 😗 😚 😙 🥲 😋 😛 😜 🤪 😝 🤗 🤭 🤫 🤔 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 😌 😔 😪 😴 😷 🤒 🤕 🤧 🥵 🥶 🥴 😵 🤯 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠",
  },
  {
    key: "hand",
    label: "Gesti",
    icon: Hand,
    emojis: "👍 👎 👌 🤌 ✌️ 🤞 🤟 🤙 👋 🤚 ✋ 🖐️ 👏 🙌 🫶 👐 🤲 🙏 💪 💅 🤳 👀 💋 👄 💁‍♀️ 🙋‍♀️ 🙆‍♀️ 🙅‍♀️ 🤷‍♀️ 💆‍♀️ 💇‍♀️ 🧖‍♀️",
  },
  {
    key: "heart",
    label: "Cuori",
    icon: Heart,
    emojis: "❤️ 🩷 🧡 💛 💚 💙 🩵 💜 🤎 🖤 🤍 💕 💞 💓 💗 💖 💘 💝 💟 ❣️ 💔 ❤️‍🔥 😻 💌",
  },
  {
    key: "beauty",
    label: "Bellezza",
    icon: Sparkles,
    emojis: "✨ 💫 ⭐ 🌟 💅 💄 💋 🪞 🧴 🧼 🫧 💆‍♀️ 💇‍♀️ 🧖‍♀️ 🛁 🕯️ 💎 👑 🎀 👗 👠 👜 🌸 🌺 🌷 🌹 💐 🌿 🍃 🌱",
  },
  {
    key: "nature",
    label: "Feste e altro",
    icon: Flower2,
    emojis: "🎁 🎉 🎊 🥂 🍾 🎄 🎅 ❄️ ☃️ 🎃 🐣 ☀️ 🌞 🌈 🌙 ⚡ 🔥 💧 ☕ 🍵 🍰 🧁 🍫 🍓 📅 ⏰ ⌛ 📍 📞 📩 ✅ ❌ ⚠️ ❓ ‼️ 💯 🆗 🔝 👉 👈 ⬆️ ⬇️",
  },
] as const;

const RECENT_KEY = "fb-wa-recent-emoji";

function readRecent(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((v) => typeof v === "string").slice(0, 32) : [];
  } catch {
    return [];
  }
}

function saveRecent(emoji: string) {
  try {
    const next = [emoji, ...readRecent().filter((e) => e !== emoji)].slice(0, 32);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Archivio del browser non disponibile: niente recenti.
  }
}

/** Pannello emoji sopra la barra di scrittura, come su WhatsApp Web. */
export function EmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  const [recent] = useState(readRecent);
  const [tab, setTab] = useState<string>(recent.length ? "recent" : "smile");
  const tabs = [
    ...(recent.length ? [{ key: "recent", label: "Recenti", icon: Clock3, emojis: recent.join(" ") }] : []),
    ...CATEGORIES,
  ];
  const active = tabs.find((t) => t.key === tab) ?? tabs[0]!;

  return (
    <div className="border-t border-[var(--wa-border)] bg-[var(--wa-panel)]">
      <div className="flex gap-1 px-3 pt-2">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              type="button"
              aria-label={t.label}
              title={t.label}
              onClick={() => setTab(t.key)}
              className={cn(
                "flex h-9 flex-1 items-center justify-center border-b-[3px] text-[var(--wa-muted)]",
                tab === t.key ? "border-[var(--wa-accent)] text-[var(--wa-accent)]" : "border-transparent"
              )}
            >
              <Icon className="size-5" />
            </button>
          );
        })}
      </div>
      <p className="px-4 pt-2 text-[13px] text-[var(--wa-muted)]">{active.label}</p>
      <div className="wa-scroll grid h-52 grid-cols-[repeat(auto-fill,minmax(40px,1fr))] content-start overflow-y-auto px-3 pb-2">
        {active.emojis.split(" ").map((emoji, i) => (
          <button
            key={`${emoji}-${i}`}
            type="button"
            onClick={() => {
              saveRecent(emoji);
              onPick(emoji);
            }}
            className="flex h-10 items-center justify-center rounded-md text-[26px] hover:bg-black/5"
          >
            {emoji}
          </button>
        ))}
      </div>
    </div>
  );
}
