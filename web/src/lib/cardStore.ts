// 人物卡存档的纯文本解析。
//
// 单独拆出来是因为它决定一件很危险的事：「没读到」绝不能被当成「没有存档」。
// 读取失败（安卓桥尚未就绪 / 存储被临时拒绝 / JSON 损坏）返回 ok:false，调用方必须
// 中止覆盖与同步删除；只有 raw 为 null（首次使用）或合法空数组才是真正的空存档。
// 纯函数，方便 selftest 直接编译断言（见 web/scripts/storage-read-selftest.mjs）。

import type { Character } from "../sheet/character";

/** 一张人物卡存档（id/名称 + 角色数据 + 修改时间）。 */
export interface SavedCard {
  id: string;
  name: string;
  char: Character;
  updatedAt: number;
}

/**
 * 人物卡存档的读取结果。
 *
 * 「没有存档」（首次使用）与「这次没读到」（安卓桥尚未就绪 / 存储被临时拒绝 / JSON 损坏）
 * 必须是两件事：前者可以创建默认卡，后者绝对不能——否则 App 会把空列表当成「没有卡」，
 * 再立刻写回，把真实存档覆盖成一张空白卡。导出时安卓分享面板会让 App 切到后台，
 * 系统回收页面后重新加载，正好可能撞上这种瞬时读取失败。
 */
export type CardsReadResult =
  | { ok: true; cards: SavedCard[] }
  | { ok: false; reason: string };

function isSavedCard(c: unknown): c is SavedCard {
  const x = c as { id?: unknown; name?: unknown; char?: unknown } | null;
  return !!x && typeof x.id === "string" && typeof x.name === "string" && !!x.char && typeof x.char === "object";
}

/** 纯文本解析（可单测）：null/undefined = 首次使用；解析失败或结构不可信一律返回 ok:false。 */
export function parseStoredCards(raw: string | null | undefined): CardsReadResult {
  if (raw === null || raw === undefined) return { ok: true, cards: [] };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { ok: false, reason: "人物卡存档不是数组" };
    const cards = parsed.filter(isSavedCard);
    // 读到一段非空数据却一张有效卡都解析不出来：这是损坏，不是「空存档」，不能当首次使用覆盖。
    if (parsed.length > 0 && cards.length === 0) return { ok: false, reason: "人物卡存档里没有可识别的有效人物卡" };
    return { ok: true, cards };
  } catch {
    return { ok: false, reason: "人物卡存档 JSON 解析失败" };
  }
}
