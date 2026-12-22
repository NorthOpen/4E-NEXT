// 速览页数据推导：从人物页同一份存档（Character）与词条数据里，算出速览页需要的全部数值。
// 计算口径与人物页保持一致（属性=基础值+种族加值；生命/回复力=职业数据+体质；攻击/伤害=攻击面板同一公式），
// 因此两页显示的数字始终同步，速览页只做「读取 + 消耗记录」，不重复维护第二套数据。
import { useEffect, useMemo, useState } from "react";
import { loadCategory } from "../data/loaders";
import { raceAdjustments } from "../sheet/subrace";
import type { Entry } from "../data/types";
import {
  applyAbilityBonus,
  armorPenaltyFor,
  cleanDisplayName,
  deriveStats,
  isHeavyArmor,
  resolveClassStats,
  parseRaceDefenses,
  parseBuiltinTrainedSkills,
  customSum,
  ABILITY_LABELS,
  ARMOR_PENALTY_SKILLS,
  SKILL_TABLE,
  type AbilityKey,
  type Character,
  type ClassStats,
  type DefenseKey,
} from "../sheet/character";
import { collectProficiencyTokens, isProficient } from "../sheet/proficiency";
import { deriveDefenses, speedInfo } from "../sheet/defense";
import { findBaseItem } from "../lib/baseitems";
import { shiftDamageDie } from "../lib/damageDice";
import { itemLevels, enhancementBonusForLevel } from "../lib/levelprices";

export interface GlanceAttackLine {
  label: string;   // 这一对攻击/伤害的自定义名称（人物页填写，未填则为空）
  ability: AbilityKey;
  total: number;
}

export interface GlanceDamageLine {
  label: string;
  ability: AbilityKey;
  dice: string;
  total: number;
}

export interface GlanceSkillLine {
  name: string;
  ability: AbilityKey;
  total: number;
  trained: boolean;
}

export interface GlanceDefenseLine {
  key: DefenseKey;
  label: string;
  value: number;
  /** 构成明细（10 + ½等级 + 属性 + 各类加值），用于悬浮说明 */
  parts: { label: string; value: number }[];
}

export interface GlanceData {
  ready: boolean;            // 词条数据是否加载完成（未完成时数值可能仍为占位）
  raceName: string;
  className: string;
  abilities: Record<AbilityKey, number>; // 含种族加值的实际属性值
  mods: Record<AbilityKey, number>;      // 属性调整值
  halfLevel: number;
  maxHp: number;
  bloodied: number;
  surgeValue: number;   // 单次回复力回复量（含人物页手动覆盖）
  surges: number;       // 回复力总次数
  attacks: GlanceAttackLine[];
  damages: GlanceDamageLine[];
  defenses: GlanceDefenseLine[];
  skills: GlanceSkillLine[];
  // 顶部速览：先攻 / 感知（被动侦查）/ 移动力
  initiative: number;
  passivePerception: number; // 被动侦查 = 10 + 侦查技能加值
  passiveInsight: number;    // 被动洞察 = 10 + 洞察技能加值
  speedText: string;
  powerMap: Map<string, Entry>;
  featMap: Map<string, Entry>;
  itemMap: Map<string, Entry>;
  classMap: Map<string, Entry>;
  enhanceOf: (slot: number) => number; // 装备槽位的增强加值（无魔法物品为 0）
}

/**
 * 速览推导所需的词条数据快照（useGlanceSource 与文字导出共用同一结构）。
 * 把「已加载的词条」与「从词条算出的数值」分开：加载是 React 侧的事，推导是纯函数。
 */
export interface GlanceSource {
  ready: boolean;
  races: Entry[];
  classes: Entry[];
  feats: Entry[];
  items: Entry[];
  powers: Entry[];
  powerMap: Map<string, Entry>;
  featMap: Map<string, Entry>;
  itemMap: Map<string, Entry>;
  classMap: Map<string, Entry>;
}

const EMPTY_CLASS: ClassStats = { baseHp: 0, hpPerLevel: 0, surges: 0, fort: 0, ref: 0, will: 0 };

/**
 * 速览所需的五类词条（loaders 内部有缓存，与人物页共用同一份请求）。
 *
 * 单独抽出来是因为主持侧的「审阅」页要在**不推导任何数值**的前提下认名字
 * （名册上的种族 / 职业、卡片网格的标题）：那里一次摊开十几张卡，
 * 每张都走一遍 useGlance 的完整推导是白算的。
 */
export function useGlanceSource(): GlanceSource {
  const [races, setRaces] = useState<Entry[]>([]);
  const [classes, setClasses] = useState<Entry[]>([]);
  const [feats, setFeats] = useState<Entry[]>([]);
  const [items, setItems] = useState<Entry[]>([]);
  const [powers, setPowers] = useState<Entry[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    const cats: [string, (e: Entry[]) => void][] = [
      ["race", setRaces],
      ["class", setClasses],
      ["feat", setFeats],
      ["equipment", setItems],
      ["power", setPowers],
    ];
    void Promise.all(
      cats.map(([cat, set]) =>
        loadCategory(cat)
          .then((list) => {
            if (alive) set(list);
          })
          .catch(console.error)
      )
    ).then(() => {
      if (alive) setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  // 映射在 memo 里现建：依赖数组只放数组本身，避免每次渲染都重算整个速览数据
  return useMemo(
    () => ({
      ready,
      races,
      classes,
      feats,
      items,
      powers,
      powerMap: new Map(powers.map((p) => [p.id, p])),
      featMap: new Map(feats.map((f) => [f.id, f])),
      itemMap: new Map(items.map((i) => [i.id, i])),
      classMap: new Map(classes.map((c) => [c.id, c])),
    }),
    [ready, races, classes, feats, items, powers]
  );
}

/**
 * 只需「这张卡是谁」的场景（审阅页的名册 / 卡片网格 / 选择弹窗）：种族名 + 职业显示名。
 * 刻意不做数值推导 —— 十几张卡同时铺开时，防御与技能那些计算没有一处会被读到。
 */
export function useCardMeta(char: Character): { race: string; cls: string; ready: boolean } {
  const src = useGlanceSource();
  return useMemo(() => {
    const race = src.races.find((r) => r.id === char.raceId);
    const c1 = src.classes.find((c) => c.id === char.classId);
    const c2 = char.hybrid ? src.classes.find((c) => c.id === char.classId2) : undefined;
    const names = [c1, c2].filter((c): c is Entry => !!c).map((c) => cleanDisplayName(c.name));
    return {
      ready: src.ready,
      race: race ? cleanDisplayName(race.name) : "",
      cls: char.hybrid && names.length ? "混职：" + names.join(" / ") : names[0] ?? "",
    };
  }, [src, char.raceId, char.classId, char.classId2, char.hybrid]);
}

/**
 * 速览页数据推导（纯函数）：计算口径与人物页保持一致（属性 = 基础值 + 种族加值；生命/回复力 = 职业数据 + 体质；
 * 攻击/伤害 = 攻击面板同一公式），速览页只做「读取 + 消耗记录」。
 *
 * 从 useGlance 的 useMemo 里抽出来：文字导出等非 React 场景要复用同一套口径 ——
 * 人物卡、速览页、导出的文档三处必须永远算出同一组数字，不能各写一份公式。
 */
export function deriveGlance(char: Character, src: GlanceSource): GlanceData {
  const { ready, races, classes, powerMap, featMap, itemMap, classMap } = src;

  const raceEntry = races.find((r) => r.id === char.raceId);
  const classEntry = classes.find((c) => c.id === char.classId);
  const classEntry2 = char.hybrid ? classes.find((c) => c.id === char.classId2) : undefined;

  // 属性：基础值 + 种族加值（与人物页 effectiveAbilities 同口径）
  const adjustments = raceAdjustments(raceEntry, races, char);
  const abilities = applyAbilityBonus(char.abilities, adjustments.bonus);
  // 职业数据：混职时两个职业的生命/回复力/防御加值相加（与人物页一致，共用 resolveClassStats）；
  // 混职吸血鬼的回复力固定 2 次、「+1强韧或意志」按角色所选防御计入
  const cls: ClassStats | undefined = classEntry ? resolveClassStats(char, classEntry, classEntry2) : undefined;
  // 防御：与人物页共用 defense.ts（装备自动加值 + 职业特性加值 + AC 属性替换）
  const raceDefs = parseRaceDefenses(raceEntry?.sourceText ?? "");
  const defense = deriveDefenses(char, { classEntry, classEntry2, classes, featMap, itemMap });
  const stats = deriveStats(
    { ...char, abilities, defenseMods: defense.statDefenseMods },
    cls ?? EMPTY_CLASS,
    raceDefs,
    defense.acKey
  );
  // 防御构成明细：10 + ½等级 + 关联属性 + 职业/种族/装备各类加值
  const modSum = (k: DefenseKey) => {
    const m = defense.statDefenseMods[k];
    return m.feat + m.enhance + m.armor + m.shield + m.other;
  };
  const bestOf = (...keys: AbilityKey[]) => {
    let best = keys[0];
    for (const k of keys) if (stats.mods[k] > stats.mods[best]) best = k;
    return best;
  };
  const acAbility = defense.acKey ? bestOf(defense.acKey, "dex", "int") : bestOf("dex", "int");
  // 数值直接取 deriveStats 的结果（与人物页同一函数），parts 仅用于展示构成
  const defLine = (key: DefenseKey, label: string, ability: AbilityKey, classBonus: number, raceBonus: number): GlanceDefenseLine => ({
    key,
    label,
    value: stats[key],
    parts: [
      { label: "基础", value: 10 },
      { label: "½等级", value: stats.halfLevel },
      ...(key === "ac" && isHeavyArmor(char)
        ? []
        : [{ label: ABILITY_LABELS[ability].zh, value: stats.mods[ability] }]),
      ...(classBonus ? [{ label: "职业", value: classBonus }] : []),
      ...(raceBonus ? [{ label: "种族", value: raceBonus }] : []),
      ...(modSum(key) ? [{ label: "装备与其他", value: modSum(key) }] : []),
    ],
  });
  const defenses: GlanceDefenseLine[] = [
    defLine("ac", "AC", acAbility, 0, 0),
    defLine("fort", "强韧", bestOf("str", "con"), cls?.fort ?? 0, raceDefs.fort ?? 0),
    defLine("ref", "反射", bestOf("dex", "int"), cls?.ref ?? 0, raceDefs.ref ?? 0),
    defLine("will", "意志", bestOf("wis", "cha"), cls?.will ?? 0, raceDefs.will ?? 0),
  ];

  const maxHp = stats.maxHp + (char.hpBonus ?? 0);
  const bloodied = Math.floor(maxHp / 2);
  const surgeValueAuto = Math.floor(maxHp / 4) + (char.surgeValueBonus ?? 0);
  // 人物页允许手动改写回复值/回复力，速览页照单全收，避免两页数字打架
  const surgeValue = char.hpNow?.surgeValue ?? surgeValueAuto;
  const surges = stats.surges + (char.surgeBonus ?? 0);

  // —— 攻击/伤害：与攻击面板同一套自动取值 ——
  const enhanceOf = (slot: number): number => {
    const id = char.equipmentSlots[slot];
    if (!id) return 0;
    const e = itemMap.get(id);
    if (!e) return 0;
    const levels = itemLevels(e.itemLevel);
    if (!levels.length) return 0;
    const tier = Math.min(char.equipmentEnhance[slot] ?? 1, levels.length);
    return enhancementBonusForLevel(levels[tier - 1]);
  };
  const diceOf = (slot: number): string => {
    const baseId = char.baseItems[slot];
    const base = baseId ? findBaseItem(baseId) : undefined;
    const weapon = base?.kind === "weapon" ? base.weapon : undefined;
    if (!weapon) return "";
    // 与人物页一致：叠加该槽位的「伤害骰等级」调整（体型/专长/特性）
    return shiftDamageDie(weapon.dice, char.weaponDieSteps?.[slot] ?? 0, weapon.category);
  };
  const profTokens = collectProficiencyTokens({
    classText: classEntry?.sourceText,
    classText2: classEntry2?.sourceText,
    raceText: raceEntry?.sourceText,
    featNames: [
      ...char.featSlots.map((id) => featMap.get(id)?.name ?? ""),
      ...(char.classGrantedFeatIds ?? []).map((id) => featMap.get(id)?.name ?? ""),
    ],
    featChoiceTokens: Object.values(char.featChoices ?? {}).map((v) => String(v).split(/\s/)[0]),
  });
  // asImplement：以法器施展（含武器作为法器使用）→ 不获得擅长加值（法器无擅长加值）
  const profOf = (slot: number, override: boolean, asImplement = false): number => {
    if (asImplement) return 0;
    const baseId = char.baseItems[slot];
    const base = baseId ? findBaseItem(baseId) : undefined;
    if (base?.kind !== "weapon" || !base.weapon) return 0;
    return override || isProficient(base.weapon, profTokens) ? base.weapon.prof : 0;
  };

  const attacks: GlanceAttackLine[] = char.combatMods.attacks.map((r, i) => {
    const slot = (r.enhanceSlot ?? 0) >= 0 ? r.enhanceSlot ?? 0 : 0;
    const profSlot = (r.profSlot ?? 0) >= 0 ? r.profSlot ?? 0 : 0;
    return {
      label: (r.label ?? "").trim(),
      ability: r.ability,
      total:
        stats.halfLevel +
        stats.mods[r.ability] +
        r.classBonus +
        profOf(profSlot, !!r.profOverride, !!r.profImplement) +
        r.feat +
        enhanceOf(slot) +
        customSum(char.customBonuses.attack[i]),
    };
  });
  const damages: GlanceDamageLine[] = char.combatMods.damages.map((r, i) => {
    const slot = (r.enhanceSlot ?? 0) >= 0 ? r.enhanceSlot ?? 0 : 0;
    return {
      label: (char.combatMods.attacks[i]?.label ?? "").trim(),
      ability: r.ability,
      dice: diceOf(slot),
      total: stats.mods[r.ability] + r.feat + enhanceOf(slot) + customSum(char.customBonuses.damage[i]),
    };
  });

  // —— 技能：与人物页技能面板同一公式（½等级 + 属性 + 受训5 + 技能巧手 + 种族/其他 − 护甲减值） ——
  const classAutoTrained = [
    ...(classEntry ? parseBuiltinTrainedSkills(classEntry.sourceText) : []),
    ...(classEntry2 ? parseBuiltinTrainedSkills(classEntry2.sourceText) : []),
  ];
  const trainedSet = new Set([...char.trainedSkills, ...classAutoTrained, ...(char.classTrainedSkills ?? [])]);
  const skillVersatile = [classEntry, classEntry2].some((e) => !!e && /^!!\s*技能巧手 Skill Versatility/m.test(e.sourceText));
  const armorBase = char.baseItems?.[5] ? findBaseItem(char.baseItems[5]) : undefined;
  const armorPen = Math.abs(armorPenaltyFor(armorBase?.kind === "armor" ? armorBase.armor?.name : undefined));
  const skills: GlanceSkillLine[] = SKILL_TABLE.map((s) => {
    const trained = trainedSet.has(s.name);
    const sm = char.skillMods[s.name] ?? { race: 0, other: 0, armor: 0 };
    return {
      name: s.name,
      ability: s.ability,
      trained,
      total:
        stats.mods[s.ability] +
        stats.halfLevel +
        (trained ? 5 : 0) +
        (skillVersatile && !trained ? 1 : 0) +
        (adjustments.skills ? adjustments.skills[s.name] ?? 0 : sm.race) +
        customSum(char.customBonuses.skill[s.name]) -
        (ARMOR_PENALTY_SKILLS.has(s.name) ? armorPen : 0),
    };
  });

  const classNames = [classEntry, classEntry2].filter((c): c is Entry => !!c).map((c) => cleanDisplayName(c.name));

  return {
    ready,
    raceName: raceEntry ? cleanDisplayName(raceEntry.name) : "",
    className: char.hybrid && classNames.length ? "混职：" + classNames.join(" / ") : classNames[0] ?? "",
    abilities,
    mods: stats.mods,
    halfLevel: stats.halfLevel,
    maxHp,
    bloodied,
    surgeValue,
    surges,
    attacks,
    damages,
    defenses,
    skills,
    initiative: stats.initiative + customSum(char.customBonuses?.init),
    passivePerception:
      10 + (skills.find((k) => k.name === "侦查")?.total ?? stats.mods.wis + stats.halfLevel) +
      customSum(char.customBonuses?.perception?.passivePerception),
    passiveInsight:
      10 + (skills.find((k) => k.name === "洞察")?.total ?? stats.mods.wis + stats.halfLevel) +
      customSum(char.customBonuses?.perception?.passiveInsight),
    speedText: speedInfo(char, raceEntry, defense.primalPredatorSpeed).text,
    powerMap,
    featMap,
    itemMap,
    classMap,
    enhanceOf,
  };
}

/** 速览页所需数据的加载 + 推导（React 入口；非 React 场景直接调用 deriveGlance）。 */
export function useGlance(char: Character): GlanceData {
  const src = useGlanceSource();
  return useMemo(() => deriveGlance(char, src), [char, src]);
}
