import { findBaseItem, BASE_ARMORS } from "../lib/baseitems";
import type { Entry } from "../data/types";
import {
  clampLevel,
  deriveAbilityScores,
  normAbilityGrowth,
  normAbilityScores,
  reconcileAbilities,
  type AbilityGrowth,
  type AbilityScores,
} from "./leveling";

export type AbilityKey = "str" | "con" | "dex" | "int" | "wis" | "cha";

// 4E 标准技能表（名称 → 关联属性）
export const SKILL_TABLE: { name: string; ability: AbilityKey }[] = [
  { name: "运动", ability: "str" },
  { name: "坚韧", ability: "con" },
  { name: "杂技", ability: "dex" },
  { name: "隐秘", ability: "dex" },
  { name: "盗术", ability: "dex" },
  { name: "神秘", ability: "int" },
  { name: "历史", ability: "int" },
  { name: "宗教", ability: "int" },
  { name: "地城", ability: "wis" },
  { name: "医疗", ability: "wis" },
  { name: "洞察", ability: "wis" },
  { name: "自然", ability: "wis" },
  { name: "侦查", ability: "wis" },
  { name: "唬骗", ability: "cha" },
  { name: "交涉", ability: "cha" },
  { name: "威吓", ability: "cha" },
  { name: "市井", ability: "cha" },
];

// 受盔甲减值影响的技能
export const ARMOR_PENALTY_SKILLS = new Set(["运动", "坚韧", "杂技", "隐秘", "盗术"]);

// 基础护甲的「检定」/「速度」减值来自护甲表同名列（基于力量/敏捷/体质的技能检定；速度由重甲给出），
// 由名称精确匹配 BASE_ARMORS 数据（未装备或未知甲种时返回 0）。
/** 由基础护甲名推导护甲检定减值（技能面板用）。 */
export function armorPenaltyFor(name: string | undefined): number {
  if (!name) return 0;
  const a = BASE_ARMORS.find((x) => x.name === name);
  return a ? a.check : 0;
}

// 技能加值：race 种族 / armor 护甲减值（自动计算）/ other 已弃用——技能「其他」改由 customBonuses.skill 条目列表承载（迁移时归并）
export type SkillMods = Record<string, { race: number; other: number; armor: number }>;

export function emptySkillMods(): SkillMods {
  const out: SkillMods = {};
  for (const s of SKILL_TABLE) out[s.name] = { race: 0, other: 0, armor: 0 };
  return out;
}

export const ABILITY_LABELS: Record<AbilityKey, { zh: string; en: string }> = {
  str: { zh: "力量", en: "Str" },
  con: { zh: "体质", en: "Con" },
  dex: { zh: "敏捷", en: "Dex" },
  int: { zh: "智力", en: "Int" },
  wis: { zh: "感知", en: "Wis" },
  cha: { zh: "魅力", en: "Cha" },
};

export interface PowerSlots {
  atWill: string[];
  encounter: string[];
  daily: string[];
  utility: string[];
  special: string[];
}

// 归一化加成结构：缺省的子字段补 0，避免求和时出现 undefined→NaN
// （旧存档/导入文件可能存了空对象 {} 作为 defenseMods/initMods 等，仅顶层 ?? 判断无法兜底）
function normDefenseMods(m: DefenseMods): DefenseMods {
  const out = emptyDefenseMods();
  for (const k of DEFENSE_BONUS_SOURCES) {
    out.ac[k] = m.ac?.[k] ?? 0;
    out.fort[k] = m.fort?.[k] ?? 0;
    out.ref[k] = m.ref?.[k] ?? 0;
    out.will[k] = m.will?.[k] ?? 0;
  }
  out.ac.other = m.ac?.other ?? 0;
  out.fort.other = m.fort?.other ?? 0;
  out.ref.other = m.ref?.other ?? 0;
  out.will.other = m.will?.other ?? 0;
  return out;
}
function normSpeedMods(m: SpeedMods): SpeedMods {
  return { power: m.power ?? 0, feat: m.feat ?? 0, item: m.item ?? 0 };
}
function normSkillMods(m: SkillMods): SkillMods {
  const out = emptySkillMods();
  for (const s of SKILL_TABLE) {
    const e = m[s.name];
    out[s.name] = { race: e?.race ?? 0, other: e?.other ?? 0, armor: e?.armor ?? 0 };
  }
  return out;
}

// 迁移旧存档：补齐新增字段（localStorage 中旧版本保存的角色缺少这些字段）
export function migrateCharacter(c: Partial<Character>): Character {
  const base = { ...defaultCharacter(), ...(c as Character) };
  const level = clampLevel(base.level);
  const rawAbilities = normAbilityScores(base.abilities, { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10 });
  // 属性成长模型的迁移（v0.4.3 起）：
  //   · 新存档：abilityBase（购点基础）+ abilityGrowth（4/8/… 级的点选）都在，
  //     最终属性一律**重新推导** —— 这是「导出再导入后 +1/+1 不算」的根因修复；
  //   · 旧存档：abilities 是含升级提升的最终值，反推出基础值与成长记录，
  //     数值保持不变，但从此可以在「升级增值管理」里查看 / 调整；
  //   · 字段被手改坏：clamp 回 8–30，非法等级 / 属性名直接丢弃。
  const storedBase = (c as { abilityBase?: unknown }).abilityBase;
  const hasStoredBase = !!storedBase && typeof storedBase === "object" && !Array.isArray(storedBase);
  const abilityBase = hasStoredBase
    ? normAbilityScores(storedBase, { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10 })
    : undefined;
  const abilityGrowth = normAbilityGrowth((c as { abilityGrowth?: unknown }).abilityGrowth);
  const reconciled = hasStoredBase
    ? { base: abilityBase as AbilityScores, growth: abilityGrowth, abilities: deriveAbilityScores(abilityBase as AbilityScores, abilityGrowth, level) }
    : reconcileAbilities(rawAbilities, level, Object.keys(abilityGrowth).length > 0 ? abilityGrowth : undefined);
  // 旧单值「其他」字段 → 自定义条目列表（迁移后归入 customBonuses，面板「其他」只读显示合计）
  const mk = (v?: number): CustomEntry[] => (v ? [{ label: "其他", value: v }] : []);
  const mkDamage = (a?: number, b?: number): CustomEntry[] => {
    const out: CustomEntry[] = [];
    if (a) out.push({ label: "其他1", value: a });
    if (b) out.push({ label: "其他2", value: b });
    return out;
  };
  // 攻击/伤害成对收敛：先按旧结构 trim 空行（blank 判定含旧 other，避免裁掉有加值的行），再补齐成对；
  // 同时按行抽取旧「其他」生成自定义列表，保证与行 index 一一对应
  const oldCombat = (base as { combatMods?: { attacks?: (AttackRowData & { other?: number })[]; damages?: (DamageRowData & { otherA?: number; otherB?: number })[] } }).combatMods;
  const normAttack = (r: AttackRowData & { other?: number }): AttackRowData & { other?: number } => ({ ...r, enhanceSlot: (r.enhanceSlot ?? -1) >= 0 ? r.enhanceSlot : 0, profSlot: (r.profSlot ?? -1) >= 0 ? r.profSlot : 0, profOverride: r.profOverride ?? false, profImplement: r.profImplement ?? false });
  const normDamage = (r: DamageRowData & { otherA?: number; otherB?: number }): DamageRowData & { otherA?: number; otherB?: number } => ({ ...r, enhanceSlot: (r.enhanceSlot ?? -1) >= 0 ? r.enhanceSlot : 0 });
  const rawAtk = (oldCombat?.attacks ?? []).map(normAttack);
  const rawDmg = (oldCombat?.damages ?? []).map(normDamage);
  const blankAtk = (r: AttackRowData & { other?: number }): boolean => r.classBonus === 0 && r.profBonus === 0 && r.feat === 0 && !(r.other ?? 0);
  const blankDmg = (r: DamageRowData & { otherA?: number; otherB?: number }): boolean => r.feat === 0 && !(r.otherA ?? 0) && !(r.otherB ?? 0);
  const attacks = trimBlankRows(rawAtk, blankAtk);
  const damages = trimBlankRows(rawDmg, blankDmg);
  // 存档中数组为空时，补回各一行的默认计算单元格（否则面板只有表头、无可计算单元格）；默认属性取角色最高属性
  const fallback = emptyCombatMods(highestAbilityKey(base.abilities ?? {}));
  const atk: (AttackRowData & { other?: number })[] = attacks.length > 0 ? attacks : fallback.attacks;
  const dmg: (DamageRowData & { otherA?: number; otherB?: number })[] = damages.length > 0 ? damages : fallback.damages;
  // 攻击与伤害现在成对增减：旧存档两边行数可能不等，按较多的一边补齐，保证 index 一一对应
  const pairs = Math.max(atk.length, dmg.length);
  while (atk.length < pairs) atk.push({ ...fallback.attacks[0] });
  while (dmg.length < pairs) dmg.push({ ...fallback.damages[0] });
  const customAtk = atk.map((r) => mk(r.other));
  const customDmg = dmg.map((r) => mkDamage(r.otherA, r.otherB));
  // 自定义条目（已有 customBonuses 的存档直接复用，逐键兜底；attack/damage 按行数切片/补齐）
  const oldCustom = (base as { customBonuses?: Partial<CustomBonuses> }).customBonuses ?? {};
  const alignRows = (arr?: CustomEntry[][]): CustomEntry[][] => Array.from({ length: pairs }, (_, i) => arr?.[i] ?? []);
  const customBonuses: CustomBonuses = {
    init: oldCustom.init ?? mk((base as { initMods?: { other?: number } }).initMods?.other),
    speed: oldCustom.speed ?? mk((base as { speedMods?: { other?: number } }).speedMods?.other),
    defense: {
      ac: oldCustom.defense?.ac ?? mk(base.defenseMods?.ac?.other),
      fort: oldCustom.defense?.fort ?? mk(base.defenseMods?.fort?.other),
      ref: oldCustom.defense?.ref ?? mk(base.defenseMods?.ref?.other),
      will: oldCustom.defense?.will ?? mk(base.defenseMods?.will?.other),
    },
    // 感知拆分为被动侦查/被动洞察两套：旧存档是单个列表（两者共享），迁移时复制到两套保持旧数值不变
    perception: migratePerception(oldCustom.perception),
    attack: oldCustom.attack?.length ? alignRows(oldCustom.attack) : customAtk,
    damage: oldCustom.damage?.length ? alignRows(oldCustom.damage) : customDmg,
    // 技能：优先复用旧 customBonuses.skill；否则把 skillMods[技能].other 单值迁成单条目
    skill: oldCustom.skill ?? migrateSkills(base.skillMods),
  };
  // 旧的 defenseMods[k].other 已迁移至 customBonuses.defense，这里归零（字段保留但不再被读取）
  const dm = normDefenseMods(base.defenseMods ?? emptyDefenseMods());
  dm.ac.other = 0;
  dm.fort.other = 0;
  dm.ref.other = 0;
  dm.will.other = 0;
  const migrated: Character = {
    ...base,
    // 等级与属性统一走校验 / 推导：等级收敛到 1–30，属性 = 基础 + 成长（封顶 30）
    level,
    abilities: reconciled.abilities,
    abilityBase: reconciled.base,
    abilityGrowth: reconciled.growth,
    portraitOriginal: (base as { portraitOriginal?: string | null }).portraitOriginal ?? null,
    portraitCropped: (base as { portraitCropped?: string | null }).portraitCropped ?? null,
    defenseMods: dm,
    speedMods: normSpeedMods(base.speedMods ?? emptySpeedMods()),
    skillMods: normSkillMods(base.skillMods ?? emptySkillMods()),
    combatMods: { attacks: atk, damages: dmg },
    customBonuses,
    baseItems: (base as { baseItems?: Record<number, string> }).baseItems ?? {},
    powerSlots: {
      atWill: base.powerSlots?.atWill ?? [],
      encounter: base.powerSlots?.encounter ?? [],
      daily: base.powerSlots?.daily ?? [],
      utility: base.powerSlots?.utility ?? [],
      special: base.powerSlots?.special ?? ["", ""],
    },
    // 玩家删除 / 替换过的自动授予记录：旧存档没有这两个字段 → 空；手改坏的类型收敛回容器类型。
    dismissedGrantedPowerIds: Array.isArray((base as { dismissedGrantedPowerIds?: unknown }).dismissedGrantedPowerIds)
      ? (base.dismissedGrantedPowerIds ?? []).filter((x): x is string => typeof x === "string" && x !== "")
      : [],
    featReplacedPowerIds: (() => {
      const raw = (base as { featReplacedPowerIds?: unknown }).featReplacedPowerIds;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
      const out: Record<number, string> = {};
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        const idx = Number(k);
        if (Number.isInteger(idx) && idx >= 0 && typeof v === "string" && v) out[idx] = v;
      }
      return out;
    })(),
    featSlots: base.featSlots ?? [],
    featChoices: (base as { featChoices?: Record<number, string> }).featChoices ?? {},
    classFeatureChoices: (base as { classFeatureChoices?: Record<string, string> }).classFeatureChoices ?? {},
    // 混职防御加值的选择（旧存档没有这个字段 → 空对象，按各职业的第一项选项计算）
    hybridDefenseChoices: (base as { hybridDefenseChoices?: Record<string, ClassDefenseKey> }).hybridDefenseChoices ?? {},
    equipmentSlots: (base.equipmentSlots ?? []).slice(0, 12), // 原下标 12（奇物）已迁移至 wondrousSlots
    adventureItems: base.adventureItems && base.adventureItems.length ? base.adventureItems.map((x) => (typeof x === "string" ? { name: x, cost: 0 } : (x as { name: string; cost: number }))) : [{ name: "", cost: 0 }, { name: "", cost: 0 }],
    money: base.money ?? { earned: 0, spent: 0 },
    // 标准购物：{ level } 表示已开启，level 是勾选那一刻锁定的「起始等级」；
    // 缺字段表示未开启（旧存档保持原样，不凭空加钱）。
    standardShopping: base.standardShopping && typeof base.standardShopping.level === "number"
      ? { level: base.standardShopping.level }
      : undefined,
    equipmentEnhance: base.equipmentEnhance ?? {},
    // 补充槽位档位：旧存档没有该字段，缺省为空（等价于全部取第 1 档，余额口径不变）
    extraSlotEnhance: (base as { extraSlotEnhance?: Record<string, number> }).extraSlotEnhance ?? {},
    // 伤害骰等级调整（键 = 装备槽位下标，值 = 提升/降低的级数；0/缺省 = 基础骰）
    weaponDieSteps: (base as { weaponDieSteps?: Record<number, number> }).weaponDieSteps ?? {},
    otherSlots: base.otherSlots ?? [],
    consumableSlots: base.consumableSlots ?? [],
    consumableQty: (base as { consumableQty?: Record<number, number> }).consumableQty ?? {},
    wondrousSlots: (() => {
      const fromField = (base as { wondrousSlots?: (string | undefined)[] }).wondrousSlots ?? [];
      if (fromField.length) return fromField;
      const old = (base.equipmentSlots ?? [])[12];
      return old ? [old] : [];
    })(),
    // 魔宠与坐骑：新字段。只在旧存档完全没有该字段时给默认值（本体 1 格、装备 0 格）；
    // 用户手动加减槽位后保持原样，不顶回默认值（与奇物/其他/消耗品一致）。
    companionBeastSlots: base.companionBeastSlots ?? [undefined],
    companionSlots: base.companionSlots ?? [],
    trainedSkills: base.trainedSkills ?? [],
  classTrainedSkills: (base as { classTrainedSkills?: string[] }).classTrainedSkills ?? [],
    // 职业特性授予、已加入威能面板的威能 id（更换职业时据此从威能面板移除）
    classGrantedPowerIds: (base as { classGrantedPowerIds?: string[] }).classGrantedPowerIds ?? [],
    // 种族授予、已加入威能面板的辅助威能 id（更换种族时据此从威能面板移除）
    raceGrantedPowerIds: (base as { raceGrantedPowerIds?: string[] }).raceGrantedPowerIds ?? [],
    // 种族特性自动授予的威能 id（特性内 [[威能]]，随基础替代/亚种增益切换变化）
    raceAutoGrantedPowerIds: (base as { raceAutoGrantedPowerIds?: string[] }).raceAutoGrantedPowerIds ?? [],
    // 职业赠送专长 id（不占用常规专长槽位，更换职业时据此清除）
    classGrantedFeatIds: (base as { classGrantedFeatIds?: string[] }).classGrantedFeatIds ?? [],
    // 仪式槽位与职业赠送仪式（不占用常规仪式槽位，更换职业时据此清除）
    ritualSlots: (base as { ritualSlots?: (string | undefined)[] }).ritualSlots ?? [],
    ritualSlotOverride: (base as { ritualSlotOverride?: number }).ritualSlotOverride,
    classGrantedRitualIds: (base as { classGrantedRitualIds?: string[] }).classGrantedRitualIds ?? [],
    classGrantedRitualSources: (base as { classGrantedRitualSources?: Record<string, string> }).classGrantedRitualSources ?? {},
    // 标记为免费获得的仪式：旧存档没有这个字段，视为全部按市场价格计入（保持原有余额不变）
    ritualFreeIds: (base as { ritualFreeIds?: string[] }).ritualFreeIds ?? [],
    // 标记为免费获得的装备：同样缺省为空（旧存档余额不变）
    freeItemIds: (base as { freeItemIds?: string[] }).freeItemIds ?? [],
    // 专长赠送威能记录（旧存档缺省为空对象）
    featGrantedPowerIds: (base as { featGrantedPowerIds?: Record<number, string[]> }).featGrantedPowerIds ?? {},
    languages: base.languages && base.languages.length ? base.languages : [""],
    actionPoints: base.actionPoints ?? 1,
    creation: base.creation ?? {
      personality: "",
      concept: "",
      background: (base as { background?: string }).background ?? "",
      notes: "",
    },
    hpNow: base.hpNow ?? {},
    hpBonus: base.hpBonus ?? 0,
    surgeBonus: base.surgeBonus ?? 0,
    surgeValueBonus: base.surgeValueBonus ?? 0,
    tempHp: base.tempHp ?? 0,
    // 抗力 / 豁免：旧存档没有这两把键 → 空列表；单条结构手改坏时按字段收敛（见 normResistances）。
    // 传入**原始存档**：补过默认值的 base 里已经是空数组，判断不出「旧卡没有这字段」与「玩家删空了」——
    // 这里两种都该得到空列表，所以直接用 c 上的原值。
    resistances: normResistances((c as { resistances?: unknown }).resistances),
    saveBonuses: normSaveBonuses((c as { saveBonuses?: unknown }).saveBonuses),
    spellbook: base.spellbook ?? [],
    backpack: base.backpack ?? [],
    powerUsed: base.powerUsed ?? {},
    equipmentUsed: base.equipmentUsed ?? {},
    featUsed: base.featUsed ?? {},
    milestones: base.milestones ?? 0,
    powerPoints: base.powerPoints ?? 0,
    // 旧存档没有 glance / 字段结构变过（defTemp 由数字改为四防对象）：统一走归一化
    glance: normGlance(base.glance),
    // 速览页备注：传入**原始存档**（不是补过默认值的 base）—— 只有原存档里没有 glanceNotes
    // 这把键时才回落旧字段，否则删空的备注会被旧字符串重新填回来。
    glanceNotes: normGlanceNotes(c),
  };
  // 旧字段 glanceNote 已被 glanceNotes 取代：从存档对象里摘掉，免得每张迁移过的卡都拖着一段不再读的字符串
  delete (migrated as Partial<Character> & { glanceNote?: string }).glanceNote;
  return migrated;
}

export interface Character {
  name: string;
  portraitOriginal?: string | null; // 立绘原图（随人物卡存储；已压缩，不随设置导出）
  portraitCropped?: string | null;  // 立绘裁切图（随人物卡存储）
  level: number;
  /** 最终基础属性 = abilityBase + 等级成长（封顶 30）；种族加值在渲染/推导时另算 */
  abilities: Record<AbilityKey, number>;
  /**
   * 购点基础值（不含升级成长）。22 点购点预算只按这份数值计算。
   * abilities = abilityBase + 等级成长（见 abilityGrowth），一次性 +1 不再直接写进 abilities。
   */
  abilityBase: Record<AbilityKey, number>;
  /**
   * 等级升级属性成长记录：键 = 等级（4/8/14/18/24/28），值 = 该级点选的两项属性。
   * 11/21 级「全部 +1」自动生效，不记录；已解锁但未点选的等级显示为待分配，不预填。
   */
  abilityGrowth: AbilityGrowth;
  defenseMods: DefenseMods;
  speedMods: SpeedMods;
  customBonuses: CustomBonuses; // 各面板详情弹窗「自定义」列条目（合计=面板「其他」）
  skillMods: SkillMods;
  combatMods: CombatMods;
  raceId?: string;
  raceAbility2Choice?: AbilityKey;
  subraceId?: string; // 所选亚种 id（如「金矮人」），无则为基础种族
  subraceBenefits?: Record<string, boolean>; // 已应用的亚种增益（键 = 增益名）
  raceSwaps?: Record<string, boolean>; // 基础种族内部可替代特性的选择（键 = 替代特性名，如「龙惧」）
  raceElementalSoul?: string; // 元素裔「元素显能」所选之魂（如「大地之魂」），13 选 1 单选互斥
  raceChoices?: Record<string, string>; // 种族单选型特性的选择，键=特性名，值=所选选项名（如野生构造→强韧；自然形态→狩猎形态）
  classId?: string;
  classId2?: string;
  hybrid?: boolean;
  /** 混职职业「选择型防御加值」的选择（键 = 混职职业 id，值 = 强韧/反射/意志；未选时取该职业的第一项） */
  hybridDefenseChoices?: Record<string, ClassDefenseKey>;
  paragonPathId?: string;
  /** 典范之道自动授予到典范槽位的威能 id（换典范/降级时据此清理；选择池型为空） */
  paragonGrantedPowerIds?: string[];
  epicDestinyId?: string;
  xp?: string;
  gender?: string;
  age?: string;
  size?: string;
  vision?: string;
  height?: string;
  weight?: string;
  alignment?: string;
  faith?: string;
  organization?: string;
  powerSlots: PowerSlots;
  powerSlotOverrides?: Partial<Record<keyof PowerSlots, number>>;
  /**
   * 玩家亲手清掉 / 覆盖掉的威能 id：自动授予不得把它补回槽位，直到玩家亲手再次选择它。
   * 不区分来源（种族 / 职业 / 专长 / 主题 / 典范），由 powerGrants.ts 统一裁决。
   */
  dismissedGrantedPowerIds?: string[];
  /**
   * 替换型专长槽位下标 → 被它替换掉的旧威能 id。
   * 专长存续期间旧威能被抑制；移除专长时旧威能回到新威能所在的格子（替换是可逆的规则效果）。
   */
  featReplacedPowerIds?: Record<number, string>;
  featSlots: string[];
  featSlotOverride?: number;
  featChoices: Record<number, string>; // 选择型专长的具体选择（键 = 专长槽位下标，值 = 所选内容如「长剑 Longsword」或「法珠」）
  classFeatureChoices: Record<string, string | string[]>; // 职业特性「选择一个」的选项（键 = "职业ID::特性标题"，值 = 所选选项名；多选型如戏法为字符串数组）
  equipmentSlots: (string | undefined)[];
  adventureItems: { id?: string; name: string; cost: number; /** 铜币整数（gear 精确价）；缺省时按 cost×100 处理 */ costCp?: number; weightLb?: number; custom?: boolean; /** 免费获得：不计入「自动花销」 */ free?: boolean }[];
  // money.spent = 旧版未拆分的手动花销历史基数；spentEntries = 可增删改的明细条目（缺省 = 无条目）
  money: { earned: number; spent: number; spentEntries?: MoneyEntry[] };
  /** 标准购物开关：{ level } = 已开启并用该等级查「标准起始装备总值」；undefined = 未开启 */
  standardShopping?: { level: number };
  equipmentEnhance: Record<number, number>;
  // 补充槽位（奇物/其他/消耗品/伙伴装备）的档位选择：键 = "组:下标"（如 "wondrous:0"），值 = 第几档（1 起）。
  // 与固定槽位的 equipmentEnhance 分开存放——两组的下标各自从 0 起，共用一个 Record<number> 会撞车。
  extraSlotEnhance?: Record<string, number>;
  // 伤害骰等级调整：键 = 装备槽位下标（0/1 = 主手/副手），值 = 相对基础伤害骰提升的级数
  // （负数 = 降低）。体型放大、专长/职业特性「伤害骰提升一级」之类都记在这里，
  // 换武器后调整仍跟槽位走；未记录的槽位视为 0 级。
  weaponDieSteps?: Record<number, number>;
  baseItems: Record<number, string>;
  otherSlots: (string | undefined)[];
  consumableSlots: (string | undefined)[];
  // 消耗品槽位数量：键 = 槽位下标，值 = 份数（缺省 1）。同一消耗品买多份不必占多个槽位；清空槽位时该键一并清除。
  consumableQty?: Record<number, number>;
  wondrousSlots: (string | undefined)[];
  // 魔宠与坐骑 · 本体：生物库里的魔宠/坐骑/伙伴（存 creature 条目 id，展示其生物数据卡）
  companionBeastSlots: (string | undefined)[];
  // 魔宠与坐骑 · 装备：符咒、缰绳、马蹄铁、坐骑甲之类（类别不限，但选择器把魔宠/坐骑/伙伴排在最前）
  companionSlots: (string | undefined)[];
  trainedSkills: string[];
  classTrainedSkills: string[]; // 职业选择型受训技能（用户从职业技能列表点选，更换职业时清除）
  // 职业特性授予、已加入威能面板的威能 id（更换职业时据此从威能面板移除，实现威能随职业走）
  classGrantedPowerIds: string[];
  // 种族授予、已加入威能面板的辅助威能 id（更换种族时据此从威能面板移除）
  raceGrantedPowerIds: string[];
  // 种族特性自动授予的威能 id（特性内 [[威能]]，随基础替代/亚种增益切换变化；区别于手动选择的辅助威能）
  raceAutoGrantedPowerIds: string[];
  // 职业赠送专长 id（如德鲁伊/神导士的「仪式施法者」奖励专长；不占用常规专长槽位）
  classGrantedFeatIds: string[];
  // 仪式槽位（默认随角色等级，可手动覆盖数量）
  ritualSlots: (string | undefined)[];
  ritualSlotOverride?: number; // 仪式槽位数覆盖（undefined = 随等级）
  classGrantedRitualIds: string[]; // 职业赠送仪式 id（不占用常规仪式槽位，更换职业时据此清除）
  classGrantedRitualSources: Record<string, string>; // 赠送仪式 id → 来源职业特性名
  // 标记为「免费获得」的仪式/武术奥义 id：这些条目不计入「自动花销」（默认空 = 全部按市场价格计入）
  ritualFreeIds?: string[];
  // 标记为「免费获得」的装备 id（魔法物品或基础件的词条 id）：这些条目的价格不计入「自动花销」。
  // 按物品记而不是按槽位记 —— 标记要跟着物品走：装备槽 → 储备页背包 → 再装回来都保持同一状态，
  // 玩家在储备页里也能直接管理。代价是同一件物品的两份副本共享标记（4E 里同名魔法物品重复很少见）。
  freeItemIds?: string[];
  // 主题（Theme）：所选主题 id 与已加入威能面板的威能 id（起始特性赠送 + 被点选的可选威能；更换/清除主题时据此移除）
  themeId?: string;
  themeGrantedPowerIds: string[];
  // 专长槽位下标 → 该专长赠送的威能 id（选择专长自动加入威能面板；清空/更换专长时据此移除）
  featGrantedPowerIds: Record<number, string[]>;
  languages: string[];
  actionPoints: number;
  creation: CharacterCreation;
  // 生命：当前值（斜杠前，未填则回退自动总值）
  hpNow: Partial<Record<"max" | "bloodied" | "surgeValue" | "surges", number>>;
  hpBonus: number; // 额外生命值
  surgeBonus: number; // 额外回复力（次数）
  surgeValueBonus: number; // 额外回复值
  tempHp: number; // 临时生命值
  // 抗力 / 豁免：生命板块「抗力与豁免」分栏里玩家自己记的两组条目（见下方 ResistEntry / SaveEntry）。
  // 不参与生命、防御等任何推导 —— 4E 的抗力与豁免加值散落在种族特性、专长、物品与威能正文里，
  // 由玩家按桌面上的实际效果手记，比自动解析可靠；人物页与速览页读写的是同一份。
  resistances: ResistEntry[];
  saveBonuses: SaveEntry[];
  // 储备页：法术书（威能槽）与背包（装备槽）
  spellbook: string[];
  backpack: string[];
  // 使用标记：斜线遮罩（键 = "atWill-0" / "e-5" / "o-1" / "c-2" / "w-0" / "m-0"）
  powerUsed: Record<string, boolean>;
  equipmentUsed: Record<string, boolean>;
  // 专长使用标记（速览页，键 = 专长槽位下标 / 职业赠送专长 "g-<id>"）
  featUsed: Record<string, boolean>;
  milestones: number; // 里程碑记录
  powerPoints: number; // 灵能点
  glance: GlanceState; // 速览页临时追踪状态
  // 速览页「备注」：玩家手动添加的小胶囊（当前条件、临时加值、DM 现场裁定），可增、可改、可删。
  // 不入 GlanceState —— 那是「休息就归零」的临时状态，备注属于玩家内容，休整后要继续留着。
  glanceNotes: string[];
}

// ====================================================================
// —— 抗力与豁免：生命板块里的两组玩家手记 ——
//
// 4E 的抗力（「火焰抗力 10」）与豁免加值（「对毒素的豁免 +5」）几乎都以自然语言散落在
// 种族特性、专长、物品与威能的正文里，自动解析既不可靠也没必要 —— 玩家在桌面上要的只是
// 一眼看到「抗什么、怕什么、哪项豁免有几多」。所以这里就是两组纯记录：类型 / 对象 → 数值，
// 不参与防御、生命等任何推导。人物页的生命板块把它们放在「额外生命值」下面，
// 外面只显示简略胶囊、点开在对话框里逐条编辑（见 components/ResistSavePanel）。
// ====================================================================

export interface ResistEntry {
  /** 伤害类型：「火焰」「寒冰」……自由文本；快捷胶囊给的是 4E 标准十种伤害类型 */
  type: string;
  /** 抗力值：只记减免量，不写「抗力」二字；负数没有意义，按 ≥ 0 收敛 */
  value: number;
}

export interface SaveEntry {
  /** 对抗的对象：「毒素」「恐惧」「死亡」……自由文本。4E 没有统一的豁免表，玩家按卡上写的填 */
  label: string;
  /** 豁免检定加值，可为负（某项豁免被削弱时留个记号） */
  value: number;
}

/** 4E 标准伤害类型（快捷胶囊按这个顺序排；顺序与官方表一致：强酸 / 寒冰 / 火焰 / 力场 / 闪电 / 暗蚀 / 毒素 / 心灵 / 光耀 / 雷鸣）。 */
export const RESIST_TYPES = ["强酸", "寒冰", "火焰", "力场", "闪电", "暗蚀", "毒素", "心灵", "光耀", "雷鸣"];

/** 数值收敛：非数字 → fallback；越界夹回区间并取整（手改坏的存档不该在界面上变成 NaN）。 */
function intIn(value: unknown, lo: number, hi: number, fallback = 0): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, Math.trunc(n)));
}

/**
 * 抗力归一化：只留 { type, value } 两条字段。
 * 没有类型的条目是「加了行还没填」的草稿（对话框关闭时会主动清掉，见 ResistSavePanel），
 * 存档里真出现也一并丢弃 —— 「5 点抗力」不写对抗什么，本身没有意义。
 */
export function normResistances(raw: unknown): ResistEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: ResistEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const type = typeof (item as { type?: unknown }).type === "string" ? (item as { type: string }).type.trim().slice(0, 12) : "";
    if (!type) continue;
    out.push({ type, value: intIn((item as { value?: unknown }).value, 0, 999) });
  }
  return out;
}

/** 豁免归一化：同 normResistances，没有对抗对象的条目同样是草稿；数值区间放到 −99…99。 */
export function normSaveBonuses(raw: unknown): SaveEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: SaveEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const label = typeof (item as { label?: unknown }).label === "string" ? (item as { label: string }).label.trim().slice(0, 12) : "";
    if (!label) continue;
    out.push({ label, value: intIn((item as { value?: unknown }).value, -99, 99) });
  }
  return out;
}

/** 抗力简写：「火焰 5」。胶囊、速览页与文字导出共用这一种写法，三处不会各写一套。 */
export function fmtResist(entry: ResistEntry): string {
  return (entry.type || "其他") + " " + entry.value;
}

/** 豁免简写：「毒素 +5」。正数带「+」，负数按原样显示。 */
export function fmtSaveBonus(entry: SaveEntry): string {
  return (entry.label || "其他") + " " + (entry.value >= 0 ? "+" + entry.value : String(entry.value));
}

// 人物创建：四个 Markdown 栏位
export interface CharacterCreation {
  personality: string; // 性格外貌
  concept: string;     // 人物设定
  background: string;  // 背景/主体奖励
  notes: string;       // 冒险笔记
}

export const CREATION_FIELDS: { key: keyof CharacterCreation; label: string; placeholder: string }[] = [
  { key: "personality", label: "性格外貌", placeholder: "外貌、性格、习惯、标志性物品……（支持 Markdown）" },
  { key: "concept", label: "人物设定", placeholder: "身份来历、动机目标、人际关系……（支持 Markdown）" },
  { key: "background", label: "背景/主体奖励", placeholder: "背景奖励、主题奖励、专长奖励……（支持 Markdown）" },
  { key: "notes", label: "冒险笔记", placeholder: "记录冒险历程、战役进度……（支持 Markdown）" },
];

// —— 速览页：一场游戏内的临时追踪状态（随人物卡存档，长休归零） ——
export interface GlanceState {
  atkTemp: number;       // 攻击临时加值（祝福/援护等，短时效果）
  dmgTemp: number;       // 伤害临时加值
  defTemp: Record<DefenseKey, number>; // 各防御的临时加值（掩蔽只加 AC/反射、回气加全部，需分别记）
  surgeTemp: number;     // 临时回复值加值（每次花回复力额外回复的生命值）
  itemDailyUsed: number; // 本日已使用的魔法物品每日威能次数
  secondWind: boolean;   // 本次遭遇是否已用过回气（Second Wind）
  deathFails: number;    // 死亡豁免失败次数（0-3）
}

export function emptyGlance(): GlanceState {
  return { atkTemp: 0, dmgTemp: 0, defTemp: { ac: 0, fort: 0, ref: 0, will: 0 }, surgeTemp: 0, itemDailyUsed: 0, secondWind: false, deathFails: 0 };
}

/** 归一化速览状态：旧存档的 defTemp 曾是单个「全防御」数字，这里摊到四防上，避免读出非对象值。 */
export function normGlance(raw: Partial<GlanceState> | undefined): GlanceState {
  const base = emptyGlance();
  if (!raw) return base;
  const dt: unknown = (raw as { defTemp?: unknown }).defTemp;
  const defTemp =
    typeof dt === "number"
      ? { ac: dt, fort: dt, ref: dt, will: dt }
      : { ...base.defTemp, ...((dt as Partial<Record<DefenseKey, number>>) ?? {}) };
  return { ...base, ...raw, defTemp };
}

/**
 * 速览备注归一化：数组只留非空字符串。
 * 早期版本（尚未发布）曾把整段备注存成一个字符串 glanceNote。
 * 只在**存档里根本没有 glanceNotes 字段**时才回落到旧字段 —— 用「数组为空」判断的话，
 * 玩家把备注全删光后旧字符串又会冒出来（实测踩过），删掉的东西不该复活。
 */
function normGlanceNotes(c: Partial<Character> & { glanceNote?: unknown }): string[] {
  if (Array.isArray(c.glanceNotes)) {
    return c.glanceNotes.filter((n): n is string => typeof n === "string" && n.trim() !== "");
  }
  const legacy = typeof c.glanceNote === "string" ? c.glanceNote.trim() : "";
  return legacy ? [legacy] : [];
}

export function defaultCharacter(): Character {
  // 购点法起始数组 10 10 10 10 10 8：8 落在随机一项属性上（每张新卡不同）
  const lowKey = ABILITY_KEYS[Math.floor(Math.random() * ABILITY_KEYS.length)];
  const abilities = { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10, [lowKey]: 8 } as Record<AbilityKey, number>;
  return {
    name: "未命名角色",
    portraitOriginal: null,
    portraitCropped: null,
    level: 1,
    abilities,
    abilityBase: { ...abilities },
    abilityGrowth: {},
    xp: "",
    subraceId: undefined,
    subraceBenefits: {},
    gender: "",
    age: "",
    size: "",
    height: "",
    weight: "",
    alignment: "",
    faith: "",
    organization: "",
    powerSlots: { atWill: [], encounter: [], daily: [], utility: [], special: ["", ""] },
    dismissedGrantedPowerIds: [],
    featReplacedPowerIds: {},
    defenseMods: emptyDefenseMods(),
    speedMods: emptySpeedMods(),
    customBonuses: emptyCustomBonuses(),
    skillMods: emptySkillMods(),
    combatMods: emptyCombatMods(highestAbilityKey(abilities)),
    featSlots: [],
    featChoices: {},
    classFeatureChoices: {},
    hybridDefenseChoices: {},
    equipmentSlots: [],
    adventureItems: [{ name: "", cost: 0 }, { name: "", cost: 0 }],
    money: { earned: 0, spent: 0 },
    equipmentEnhance: {},
    extraSlotEnhance: {},
    weaponDieSteps: {},
    baseItems: {},
    otherSlots: [],
    consumableSlots: [],
    consumableQty: {},
    wondrousSlots: [],
    companionBeastSlots: [undefined],
    companionSlots: [],
    trainedSkills: [],
    classTrainedSkills: [],
    classGrantedPowerIds: [],
    raceGrantedPowerIds: [],
    raceAutoGrantedPowerIds: [],
    classGrantedFeatIds: [],
    ritualSlots: [],
    classGrantedRitualIds: [],
    classGrantedRitualSources: {},
    themeId: undefined,
    themeGrantedPowerIds: [],
    featGrantedPowerIds: {},
    languages: [""],
    actionPoints: 1,
    creation: { personality: "", concept: "", background: "", notes: "" },
    hpNow: {},
    hpBonus: 0,
    surgeBonus: 0,
    surgeValueBonus: 0,
    tempHp: 0,
    resistances: [],
    saveBonuses: [],
    spellbook: [],
    backpack: [],
    powerUsed: {},
    equipmentUsed: {},
    featUsed: {},
    milestones: 0,
    powerPoints: 0,
    glance: emptyGlance(),
    glanceNotes: [],
  };
}

export function toggleId(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

export function flattenPowerSlots(slots: PowerSlots): string[] {
  return [...slots.atWill, ...slots.encounter, ...slots.daily, ...slots.utility];
}

// 职业特性授予的威能应进哪个威能面板空位：
// - 特性/种族/专长/套装类威能（powerKind=feature/racial/feat/item-set）→ 种族/职业威能（不占用标准空位）
// - 辅助威能 → 辅助空位；随意/遭遇/每日攻击 → 对应标准空位（占用标准空位）
// - 无法判定的其他类型 → 归入种族/职业威能（视为额外威能）
export function grantedPowerCategory(usage?: string, powerKind?: string): keyof PowerSlots | undefined {
  if (powerKind === "racial" || powerKind === "feat" || powerKind === "feature" || powerKind === "item-set") return "special";
  if (powerKind === "utility") return "utility";
  if (usage === "at-will") return "atWill";
  if (usage === "encounter") return "encounter";
  if (usage === "daily") return "daily";
  return "special";
}

// 威能名尾缀 → 槽位归类（自设/homebrew 威能常用「攻击N/辅助N」编码等级与频率）：
// - 攻击1 → 随意(atWill)；攻击N(N∈遭遇级) → 遭遇；攻击N(N∈每日级) → 每日
// - 辅助N → 辅助(utility)
// 用于种族/职业/专长赠送威能时，优先按名称尾缀决定落入哪个威能面板空位。
export const ENCOUNTER_POWER_LEVELS = new Set([3, 7, 11, 13, 17, 23, 27]);
export const DAILY_POWER_LEVELS = new Set([5, 9, 15, 19, 20, 25, 29]);
export function powerNameSlot(name?: string): keyof PowerSlots | undefined {
  if (!name) return undefined;
  let m = name.match(/(?:^|\s)攻击(\d+)\s*$/);
  if (m) {
    const n = parseInt(m[1], 10);
    if (n === 1) return "atWill";
    if (ENCOUNTER_POWER_LEVELS.has(n)) return "encounter";
    if (DAILY_POWER_LEVELS.has(n)) return "daily";
    return undefined;
  }
  m = name.match(/(?:^|\s)辅助(\d+)\s*$/);
  if (m) return "utility";
  return undefined;
}

// 各频率「等级槽位」获得的角色等级（官方升级表；用于推导每个空位应填充的威能等级）
export const ENCOUNTER_SLOT_LEVELS = [1, 3, 7, 13, 17, 23, 27];
export const DAILY_SLOT_LEVELS = [1, 5, 9, 15, 19, 25, 29];
export const UTILITY_SLOT_LEVELS = [2, 6, 10, 16, 22];
// 典范/传奇槽位对应的具体威能等级（典范遭遇=11、典范每日=20、典范辅助=12、传奇辅助=26；随意无典范/传奇）
export const PARAGON_SLOT_LEVELS = { atWill: 1, encounter: 11, daily: 20, utility: 12 } as const;
export const LEGENDARY_SLOT_LEVEL = 26;
// 槽位等级：数字 = 具体等级；"paragon"/"legendary" = 典范/传奇槽位（无等级数字）
export type SlotLevel = number | "paragon" | "legendary";

// 授予威能应落入哪个槽位：优先按名称尾缀，否则回退到 usage/powerKind 规则。
// 种族/职业/专长赠送的辅助威能（如牧师「治愈真言」）不占 2/6/10/… 标准辅助槽位，一律送入「种族/职业威能」。
export function grantedPowerSlot(usage?: string, powerKind?: string, name?: string): keyof PowerSlots {
  const fromName = powerNameSlot(name);
  if (fromName === "utility") return "special";
  if (fromName) return fromName;
  const cat = grantedPowerCategory(usage, powerKind);
  if (cat === "utility") return "special";
  return cat ?? "special";
}

export function setPowerSlot(slots: PowerSlots, cat: keyof PowerSlots, index: number, id: string): PowerSlots {
  const arr = [...slots[cat]];
  while (arr.length <= index) arr.push("");
  arr[index] = id;
  return { ...slots, [cat]: arr };
}

export function clearPowerSlot(slots: PowerSlots, cat: keyof PowerSlots, index: number): PowerSlots {
  const arr = [...slots[cat]];
  if (arr[index] !== undefined) arr[index] = "";
  return { ...slots, [cat]: arr };
}

export function setFeatSlot(feats: string[], index: number, id: string): string[] {
  const arr = [...feats];
  while (arr.length <= index) arr.push("");
  arr[index] = id;
  return arr;
}

export function clearFeatSlot(feats: string[], index: number): string[] {
  const arr = [...feats];
  if (arr[index] !== undefined) arr[index] = "";
  return arr;
}

// 装备槽位（13 格，与 EQUIPMENT_SLOTS 下标对应）
export const EQUIPMENT_SLOTS: string[] = ["主手", "副手", "佩戴", "头部", "颈部", "护甲", "腰部", "臂部", "手部", "戒指", "戒指", "足部", "奇物"];

// 可增减槽位组的标识：固定 13 格（fixed）/ 其他 / 消耗品 / 奇物 / 魔宠与坐骑。
// 使用标记（equipmentUsed）的键前缀由这里派生，人物页与速览页共用同一份映射。
export type EquipSlotKind = "fixed" | "other" | "consumable" | "wondrous" | "companion";

const EQUIP_USED_PREFIX: Record<EquipSlotKind, string> = { fixed: "e", other: "o", consumable: "c", wondrous: "w", companion: "m" };

export function equipUsedKey(kind: EquipSlotKind, index: number): string {
  return EQUIP_USED_PREFIX[kind] + "-" + index;
}

export function setEquipmentSlot(slots: (string | undefined)[], index: number, id: string): (string | undefined)[] {
  const arr = [...slots];
  while (arr.length <= index) arr.push(undefined);
  arr[index] = id;
  return arr;
}

export function clearEquipmentSlot(slots: (string | undefined)[], index: number): (string | undefined)[] {
  const arr = [...slots];
  if (arr[index] !== undefined) arr[index] = undefined;
  return arr;
}

// 仪式槽位（默认随角色等级；index 超出时自动补空槽）
export function setRitualSlot(slots: (string | undefined)[], index: number, id: string): (string | undefined)[] {
  const arr = [...slots];
  while (arr.length <= index) arr.push(undefined);
  arr[index] = id;
  return arr;
}

export function clearRitualSlot(slots: (string | undefined)[], index: number): (string | undefined)[] {
  const arr = [...slots];
  if (arr[index] !== undefined) arr[index] = undefined;
  return arr;
}

// —— 花销标记：哪些装备 / 仪式是「免费获得」的（不计入自动花销） ——
// 装备按词条 id 记，因此标记天然跟着物品走：装备槽 → 储备页背包 → 再装回来都保持同一状态。
export function isItemFree(c: Character, id: string | undefined): boolean {
  return !!id && (c.freeItemIds ?? []).includes(id);
}

export function toggleItemFree(c: Character, id: string): Character {
  const cur = new Set(c.freeItemIds ?? []);
  if (cur.has(id)) cur.delete(id);
  else cur.add(id);
  return { ...c, freeItemIds: [...cur] };
}

export function isRitualFree(c: Character, id: string | undefined): boolean {
  return !!id && (c.ritualFreeIds ?? []).includes(id);
}

export function toggleRitualFreeId(c: Character, id: string): Character {
  const cur = new Set(c.ritualFreeIds ?? []);
  if (cur.has(id)) cur.delete(id);
  else cur.add(id);
  return { ...c, ritualFreeIds: [...cur] };
}

// 职业变体名 → 基础职业名（去括号变体 + 「混职」前缀），用于匹配 powerByGrantedBy
export function baseClassName(name: string): string {
  return name.replace(/（[^）]*）/g, "").replace(/^混职/, "").trim();
}

// 纯中文名：剥离英文后缀与（变体）括号，如 "战士 Fighter" → "战士"。用于匹配专长前提里的中文职业/种族名
export function zhName(name: string): string {
  const i = name.search(/[a-zA-Z]/);
  const base = i < 0 ? name : name.slice(0, i);
  return base.replace(/（[^（）]*）/g, "").replace(/^混职/, "").trim();
}

// 变种职业名解析：战士（武器大师）→ { parent: 战士, variant: 武器大师 }
export function parseVariant(name: string): { parent: string; variant?: string } {
  const m = name.match(/^(.+?)（(.+)）$/);
  if (m) return { parent: m[1], variant: m[2] };
  return { parent: name };
}

export function cleanDisplayName(name: string): string {
  const { parent, variant } = parseVariant(name);
  return variant ? parent + "·" + variant : name;
}

// 中文属性名 → AbilityKey
export const ABILITY_ZH: Record<string, AbilityKey> = {
  力量: "str", 体质: "con", 敏捷: "dex", 智力: "int", 感知: "wis", 魅力: "cha",
};

export interface RaceAbilityInfo {
  one?: AbilityKey;
  two: AbilityKey[];
}

export function parseRaceAbilities(race?: { abilityOne?: string; abilityTwo?: string }): RaceAbilityInfo {
  const one = race?.abilityOne ? ABILITY_ZH[race.abilityOne] : undefined;
  const two = (race?.abilityTwo ?? "")
    .split("或")
    .map((s) => ABILITY_ZH[s.trim()])
    .filter((k): k is AbilityKey => !!k);
  return { one, two };
}

export function racialBonus(race?: { abilityOne?: string; abilityTwo?: string }, choice?: AbilityKey): Partial<Record<AbilityKey, number>> {
  const { one, two } = parseRaceAbilities(race);
  const bonus: Partial<Record<AbilityKey, number>> = {};
  if (one) bonus[one] = 2;
  const picked = choice ?? two[0];
  if (picked) bonus[picked] = (bonus[picked] ?? 0) + 2;
  return bonus;
}

export function applyAbilityBonus(abilities: Record<AbilityKey, number>, bonus: Partial<Record<AbilityKey, number>>): Record<AbilityKey, number> {
  const out = { ...abilities };
  for (const [k, v] of Object.entries(bonus)) {
    if (v) out[k as AbilityKey] += v;
  }
  return out;
}

const ABBR_TO_KEY: Record<string, AbilityKey> = { STR: "str", CON: "con", DEX: "dex", INT: "int", WIS: "wis", CHA: "cha" };

export interface ClassSkill {
  name: string;
  ability: AbilityKey;
}

// 解析「职业技能：神秘(Int)、运动(Str)…」列表
export function parseClassSkills(text: string): ClassSkill[] {
  const m = text.match(/职业技能：[^\n]*/);
  if (!m) return [];
  const list = m[0].replace(/职业技能：/, "").replace(/''/g, "");
  const skills: ClassSkill[] = [];
  const re = /([^\s、，,()]+)\s*\((Str|Con|Dex|Int|Wis|Cha)\)/gi;
  let mm: RegExpExecArray | null;
  while ((mm = re.exec(list)) !== null) {
    const key = ABBR_TO_KEY[mm[2].toUpperCase()];
    if (key) skills.push({ name: mm[1], ability: key });
  }
  return skills;
}

export function parseTrainedSkillCount(text: string): number {
  const m = text.match(/选择(\d+)个(?:额外的)?受训技能/);
  return m ? parseInt(m[1], 10) : 0;
}

// 解析「受训技能：隐秘。1级时…」开头的内置自动受训技能（如刺客的隐秘）
export function parseBuiltinTrainedSkills(text: string): string[] {
  const m = text.match(/受训技能：([^。\n]*)/);
  if (!m) return [];
  return m[1]
    .replace(/''/g, "") // 原文为「''受训技能：''隐秘。」，去除引号标记
    .split(/[、，，,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function abilityModifier(score: number): number {
  return Math.floor((score - 10) / 2);
}

export interface ClassStats {
  baseHp: number;
  hpPerLevel: number;
  surges: number;
  /** surges 已是最终次数（混职吸血鬼「你都只有2次恢复力」）：不再加体质调整值 */
  surgesFixed?: boolean;
  fort: number;
  ref: number;
  will: number;
}

// —— 职业「防御加值」行：固定加值 + 选择型加值 ——
// 普通职业写作「+1强韧，+1反射」；混职职业按混职规则只给一项加值，部分职业还让玩家指定加到哪一项
// （如混职吸血鬼「+1强韧或意志」、混职神罚使「+1强韧，反射，或意志」）。混职规则原文：
// 「你同时获得两个混职职业的防御加值。在相同防御上的加值会累加。一些混职职业会让你选择将加值加到哪一项防御上。」
export type ClassDefenseKey = "fort" | "ref" | "will";
export const CLASS_DEFENSE_ZH: Record<ClassDefenseKey, string> = { fort: "强韧", ref: "反射", will: "意志" };

export interface ClassDefenseSpec {
  fixed: Record<ClassDefenseKey, number>;
  /** 选择型加值：value 加到 options 中的一项（由玩家选择，缺省取第一项） */
  choose?: { value: number; options: ClassDefenseKey[] };
}

const DEFENSE_KEY_OF: Record<string, ClassDefenseKey> = { 强韧: "fort", 反射: "ref", 意志: "will" };

/** 解析「''防御加值：''…」行：固定加值（+1强韧，+1反射）与选择型加值（+1强韧或意志）。 */
export function parseClassDefenseSpec(text: string): ClassDefenseSpec {
  const fixed: Record<ClassDefenseKey, number> = { fort: 0, ref: 0, will: 0 };
  const line = (text.match(/防御加值[：:]\s*''?([^\n]*)/)?.[1] ?? "").replace(/''/g, "").trim();
  if (!line) return { fixed };
  const pluses = [...line.matchAll(/\+(\d+)\s*(强韧|反射|意志)/g)];
  // 选择型：整行只有一种加值数值，用「或」列出可选的防御（混职职业的写法）
  if (line.includes("或") && new Set(pluses.map((m) => m[1])).size <= 1) {
    const options: ClassDefenseKey[] = [];
    for (const m of line.matchAll(/强韧|反射|意志/g)) {
      const key = DEFENSE_KEY_OF[m[0]];
      if (key && !options.includes(key)) options.push(key);
    }
    if (options.length) return { fixed, choose: { value: Number(pluses[0]?.[1] ?? 1), options } };
  }
  for (const m of pluses) fixed[DEFENSE_KEY_OF[m[2]]] = Number(m[1]);
  return { fixed };
}

/** 把防御加值规格落到具体防御：选择型取玩家所选（未选/非法时取第一项）。 */
export function applyClassDefense(spec: ClassDefenseSpec, choice?: ClassDefenseKey): Record<ClassDefenseKey, number> {
  const out = { ...spec.fixed };
  if (spec.choose) {
    const pick = choice && spec.choose.options.includes(choice) ? choice : spec.choose.options[0];
    out[pick] += spec.choose.value;
  }
  return out;
}

// 每日回复力：「9 + 体质调整值」（普通职业，之后再加体质调整值）／裸数值（混职职业，按混职规则两个职业相加后
// 再加一次体质调整值）／「你都只有2次恢复力」（混职吸血鬼，最终次数固定，不再相加、也不加体质调整值）。
// 普通职业写成裸数值时（如吸血鬼「每日回复力：2」）同样是最终次数：只有写「+ 体质调整值」的职业才加体质调整值。
export function parseClassSurges(text: string, hybridClass = false): { value: number; fixed: boolean } {
  const line = (text.match(/每日回复力[：:]\s*''?([^\n]*)/)?.[1] ?? "").replace(/''/g, "").trim();
  if (!line) return { value: 0, fixed: false };
  const num = (s: string) => parseFloat(s);
  if (line.includes("体质调整值")) {
    const m = line.match(/(\d+(?:\.\d+)?)/);
    return { value: m ? num(m[1]) : 0, fixed: false };
  }
  const only = line.match(/(?:只有|仅有)\s*(\d+(?:\.\d+)?)\s*次/);
  if (only) return { value: num(only[1]), fixed: true };
  const bare = line.match(/^(\d+(?:\.\d+)?)/);
  if (bare) return { value: num(bare[1]), fixed: !hybridClass };
  const any = line.match(/(\d+(?:\.\d+)?)/);
  return { value: any ? num(any[1]) : 0, fixed: false };
}

export interface ClassStatsOptions {
  /** 选择型防御加值的玩家选择（如混职吸血鬼「+1强韧或意志」选了意志） */
  defenseChoice?: ClassDefenseKey;
  /** 该条目是混职版本（Entry.hybrid === "是"）：混职职业的裸数值回复力要与另一职业相加后再加体质调整值 */
  hybridClass?: boolean;
}

export function parseClassStats(text: string, opts: ClassStatsOptions = {}): ClassStats {
  const pick = (re: RegExp): number => {
    const m = text.match(re);
    return m ? parseFloat(m[1]) : 0;
  };
  const surges = parseClassSurges(text, !!opts.hybridClass);
  const def = applyClassDefense(parseClassDefenseSpec(text), opts.defenseChoice);
  return {
    baseHp: pick(/起始HP：[^0-9]*(\d+(?:\.\d+)?)/),
    hpPerLevel: pick(/每级增加HP：[^0-9]*(\d+(?:\.\d+)?)/),
    surges: surges.value,
    ...(surges.fixed ? { surgesFixed: true } : {}),
    fort: def.fort,
    ref: def.ref,
    will: def.will,
  };
}

/** 混职合并：起始HP/每级HP/回复力求和向下取整，同防御上的加值累加（混职规则）。
 *  回复力特例：混职吸血鬼的「你都只有2次恢复力」是最终值，不与另一职业相加、也不加体质调整值。 */
export function mergeHybridClassStats(a: ClassStats, b: ClassStats): ClassStats {
  const fixed = a.surgesFixed ? a : b.surgesFixed ? b : undefined;
  return {
    baseHp: Math.floor(a.baseHp + b.baseHp),
    hpPerLevel: Math.floor(a.hpPerLevel + b.hpPerLevel),
    surges: fixed ? fixed.surges : Math.floor(a.surges + b.surges),
    ...(fixed ? { surgesFixed: true } : {}),
    fort: a.fort + b.fort,
    ref: a.ref + b.ref,
    will: a.will + b.will,
  };
}

/** 由角色与职业条目推出最终职业数值（非混职只取主职；混职合并两个职业并带上防御选择）。 */
export function resolveClassStats(char: Character, classEntry?: Entry, classEntry2?: Entry): ClassStats | undefined {
  if (!classEntry) return undefined;
  const choices = char.hybridDefenseChoices ?? {};
  const of = (e: Entry) => parseClassStats(e.sourceText, { defenseChoice: choices[e.id], hybridClass: e.hybrid === "是" });
  const a = of(classEntry);
  if (!classEntry2) return a;
  return mergeHybridClassStats(a, of(classEntry2));
}

export type DefenseKey = "ac" | "fort" | "ref" | "will";

// 面板上可直接编辑的防御加值来源（「其他」已移入详情弹窗的自定义列，由 customBonuses.defense 提供）
export const DEFENSE_BONUS_SOURCES = ["feat", "enhance", "armor", "shield"] as const;
export type DefenseBonusSource = (typeof DEFENSE_BONUS_SOURCES)[number];

// DefenseMods 显式保留 other 键：防御推导时由 defense.ts 注入「自定义列合计 + 职业特性加值」，
// 但 other 不再出现在 DEFENSE_BONUS_SOURCES（不参与面板内联输入，仅存于数据层）
export type DefenseMods = Record<DefenseKey, Record<DefenseBonusSource, number> & { other: number }>;

export function emptyDefenseMods(): DefenseMods {
  return {
    ac: { feat: 0, enhance: 0, armor: 0, shield: 0, other: 0 },
    fort: { feat: 0, enhance: 0, armor: 0, shield: 0, other: 0 },
    ref: { feat: 0, enhance: 0, armor: 0, shield: 0, other: 0 },
    will: { feat: 0, enhance: 0, armor: 0, shield: 0, other: 0 },
  };
}

// 种族防御加值：解析正文「你在强韧/反射/意志上获得+N种族加值」
export interface RaceDefenseBonus {
  fort?: number;
  ref?: number;
  will?: number;
}

export function parseRaceDefenses(text: string): RaceDefenseBonus {
  const out: RaceDefenseBonus = {};
  const grab = (k: keyof RaceDefenseBonus, zh: string) => {
    const m = text.match(new RegExp("你在" + zh + "上获得\\+?(\\d+)种族加值"));
    if (m) out[k] = parseInt(m[1], 10);
  };
  grab("fort", "强韧");
  grab("ref", "反射");
  grab("will", "意志");
  return out;
}

// 移动力来源加值（「其他」已移入详情弹窗的自定义列，由 customBonuses.speed 提供）
export type SpeedMods = {
  power: number;
  feat: number;
  item: number;
};

export function emptySpeedMods(): SpeedMods {
  return { power: 0, feat: 0, item: 0 };
}

// 手动花销明细条目：一笔可独立编辑/删除的花销。
// 旧版只有 money.spent 累计数（无法拆分），该数保留为「历史基数」；新增加的花销全部落成条目。
// 总手动花销 = money.spent + Σ(spentEntries.amount)。
export interface MoneyEntry {
  id: string;
  label: string;  // 备注（可为空，面板里可补）
  amount: number; // 金额 gp（非负）
}

// —— 详情弹窗「自定义」列 ——
// 每个面板一个 {label, value} 条目列表；列表合计即为该面板的「其他」加值。
// 用户在详情弹窗右栏增删/编辑条目，面板上的「其他」只读显示合计，点击可重新展开详情。
export interface CustomEntry {
  label: string; // 条目名（默认「其他」）
  value: number; // 数值（可为负）
}

export interface CustomBonuses {
  init: CustomEntry[];                        // 先攻
  speed: CustomEntry[];                       // 移动力
  defense: Record<DefenseKey, CustomEntry[]>; // 抵御（AC/强韧/反射/意志）
  perception: { passivePerception: CustomEntry[]; passiveInsight: CustomEntry[] }; // 感知（被动侦查/被动洞察各自一套）
  attack: CustomEntry[][];                    // 攻击每行一个列表（替代原 other）
  damage: CustomEntry[][];                    // 伤害每行一个列表（合并替代原 otherA/otherB）
  skill: Record<string, CustomEntry[]>;       // 技能（技能名 → 条目列表，替代原 skillMods.other 单值）
}

export const customSum = (e?: CustomEntry[]): number => (e ?? []).reduce((s, x) => s + (x.value ?? 0), 0);

/** 迁移技能自定义数据：新结构为「技能名 → 条目列表」，旧结构是 skillMods[技能名].other 单值——转成单条目保持旧数值不变。 */
export function migrateSkills(skillMods: SkillMods | undefined): Record<string, CustomEntry[]> {
  const out: Record<string, CustomEntry[]> = {};
  if (!skillMods) return out;
  for (const name of Object.keys(skillMods)) {
    const v = skillMods[name]?.other;
    if (v) out[name] = [{ label: "其他", value: v }];
    else out[name] = [];
  }
  return out;
}

/** 迁移感知自定义数据：新结构为「被动侦查/被动洞察」两套，旧结构是单个共享列表（数组）——复制到两套以保持旧数值不变。 */
export function migratePerception(p: CustomBonuses["perception"] | undefined): CustomBonuses["perception"] {
  if (Array.isArray(p)) return { passivePerception: p.slice(), passiveInsight: p.slice() };
  return { passivePerception: p?.passivePerception ?? [], passiveInsight: p?.passiveInsight ?? [] };
}

export function emptyCustomBonuses(): CustomBonuses {
  return {
    init: [],
    speed: [],
    defense: { ac: [], fort: [], ref: [], will: [] },
    perception: { passivePerception: [], passiveInsight: [] },
    attack: [[]],
    damage: [[]],
    skill: {},
  };
}

// —— 攻击/伤害面板 ——
// 攻击行：½等级与属性调整值自动计算（属性由 ability 指定），其余为手动加值；
// 原「其他」字段已迁至 customBonuses.attack（每行一个自定义条目列表）
export interface AttackRowData {
  label?: string;          // 该「攻击 + 伤害」对的自定义名称（如「长剑·主手」），两张表与速览页共用
  ability: AbilityKey;     // 关联属性（用于自动填充属性调整值）
  classBonus: number;      // 职业加值
  profBonus: number;       // 熟练加值（兼容旧存档的纯手动值，新版本由 profSlot 自动计算）
  profSlot?: number;       // 熟练加值来源装备槽位（0/1 = 主手/副手基础武器，自动取擅长加值；缺省按 0 处理）
  profOverride?: boolean;  // 手动视为擅长（覆盖自动擅长判定，用于选择型专长等无法自动判定的情况）
  profImplement?: boolean; // 以法器施展（含「武器作为法器使用」）：按规则不获得擅长加值，熟练加值恒为 0
  feat: number;            // 专长加值
  enhanceSlot?: number;    // 增强加值来源装备槽位（0/1 = 主手/副手魔法物品，自动计算；缺省按 0 处理）
}

// 伤害行：伤害骰由所选槽位（主手/副手）的基础武器自动获取，属性调整值自动计算，其余为手动加值；
// 原「其他1/其他2」字段已迁至 customBonuses.damage（每行一个自定义条目列表）
export interface DamageRowData {
  ability: AbilityKey;   // 关联属性（用于自动填充属性调整值）
  feat: number;          // 专长加值
  enhanceSlot?: number;  // 伤害骰/增强加值来源装备槽位（0/1 = 主手/副手，自动计算；缺省按 0 处理）
}

export interface CombatMods {
  attacks: AttackRowData[];
  damages: DamageRowData[];
}

// 返回属性值最高的属性键（并列时按 ABILITY_KEYS 顺序取第一个）
export function highestAbilityKey(abilities: Partial<Record<AbilityKey, number>>): AbilityKey {
  let best: AbilityKey = ABILITY_KEYS[0];
  let bestVal = -Infinity;
  for (const k of ABILITY_KEYS) {
    const v = abilities[k] ?? -Infinity;
    if (v > bestVal) { bestVal = v; best = k; }
  }
  return best;
}

export function emptyCombatMods(ability: AbilityKey = "str"): CombatMods {
  return {
    attacks: [
      { ability, classBonus: 0, profBonus: 0, profSlot: 0, profOverride: false, profImplement: false, feat: 0, enhanceSlot: 0 },
    ],
    damages: [
      { ability, feat: 0, enhanceSlot: 0 },
    ],
  };
}

// 判定空白的攻击/伤害行（全为 0），用于迁移时收敛旧存档的多余空行
// （迁移在 migrateCharacter 内联实现，带旧「其他」字段的版本判定）
function trimBlankRows<T>(rows: T[], isBlank: (r: T) => boolean): T[] {
  const out = [...rows];
  while (out.length > 1 && isBlank(out[out.length - 1])) out.pop();
  return out;
}

export interface DerivedStats {
  mods: Record<AbilityKey, number>;
  halfLevel: number;
  ac: number;
  fort: number;
  ref: number;
  will: number;
  initiative: number;
  maxHp: number;
  bloodied: number;
  surgeValue: number;
  hpPerLevel: number;
  surges: number;
  passiveInsight: number;
  passivePerception: number;
}

// 是否穿着重甲（链甲/鳞甲/板甲）：穿着重甲不能将属性调整值加到 AC 上，除非有特殊效果让其这么做。
export function isHeavyArmor(c: Character): boolean {
  const armorBase = c.baseItems?.[5] ? findBaseItem(c.baseItems[5]) : undefined;
  return armorBase?.kind === "armor" && armorBase.armor?.category === "重甲";
}

export function deriveStats(c: Character, cls?: ClassStats, raceDefs?: RaceDefenseBonus, acKey?: AbilityKey): DerivedStats {
  const halfLevel = Math.floor(c.level / 2);
  const mod = abilityModifier;
  const mods: Record<AbilityKey, number> = {
    str: mod(c.abilities.str),
    con: mod(c.abilities.con),
    dex: mod(c.abilities.dex),
    int: mod(c.abilities.int),
    wis: mod(c.abilities.wis),
    cha: mod(c.abilities.cha),
  };
  const cb = cls ?? { baseHp: 0, hpPerLevel: 0, surges: 0, fort: 0, ref: 0, will: 0 };
  const rd = raceDefs ?? {};
  const dm = c.defenseMods ?? emptyDefenseMods();
  const dSum = (k: DefenseKey): number => {
    const m = dm[k];
    return m ? m.feat + m.enhance + m.armor + m.shield + m.other : 0;
  };
  // 生命上限 = 职业起始 HP + 体质值 + 每级增加 HP ×（等级 − 1）
  const maxHp = cb.baseHp + c.abilities.con + cb.hpPerLevel * Math.max(0, c.level - 1);
  // AC 属性调整：默认取敏捷/智力较高者；守护者之力（守望者）等可改用其他属性。
  // 穿着重甲时属性调整值不计入 AC（万律书·护甲类型-重甲），除非有特殊效果允许。
  const acMod = isHeavyArmor(c) ? 0 : (acKey ? Math.max(mods[acKey], mods.dex, mods.int) : Math.max(mods.dex, mods.int));
  return {
    mods,
    halfLevel,
    ac: 10 + halfLevel + acMod + dSum("ac"),
    fort: 10 + halfLevel + Math.max(mods.str, mods.con) + cb.fort + dSum("fort") + (rd.fort ?? 0),
    ref: 10 + halfLevel + Math.max(mods.dex, mods.int) + cb.ref + dSum("ref") + (rd.ref ?? 0),
    will: 10 + halfLevel + Math.max(mods.wis, mods.cha) + cb.will + dSum("will") + (rd.will ?? 0),
    initiative: mods.dex + halfLevel,
    maxHp,
    bloodied: Math.floor(maxHp / 2),
    surgeValue: Math.floor(maxHp / 4),
    hpPerLevel: cb.hpPerLevel,
    // 固定次数的回复力（混职吸血鬼：只有 2 次）不再加体质调整值
    surges: cb.surges + (cb.surgesFixed ? 0 : mods.con),
    passiveInsight: 10 + mods.wis + halfLevel,
    passivePerception: 10 + mods.wis + halfLevel,
  };
}

// 22 购点法（国内 4e 社群规则）：
// 起始数组 8、10、10、10、10、10（基准总花费 10 点），22 点预算用于提升。
// 花费表（从 10 起的累计）：11→1、12→2、13→3、14→5、15→7、16→9、17→12、18→16；
// 8→9 花 1、8→10 花 2；即从 8 起累计 8:0、9:1、10:2、11:3、12:4、13:5、14:7、15:9、16:11、17:14、18:18。
export const BUY_POINTS = 22;

export const ABILITY_KEYS: AbilityKey[] = ["str", "con", "dex", "int", "wis", "cha"];

const BUY_COST: Record<number, number> = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9, 16: 11, 17: 14, 18: 18 };

export function abilityBuyCost(score: number): number {
  if (score <= 8) return 0;
  if (score >= 18) return 18;
  return BUY_COST[score];
}

// 已用购点（不含种族加值）；初始数组基准 10 点
export function buyPointsUsed(abilities: Record<AbilityKey, number>): number {
  return ABILITY_KEYS.reduce((sum, k) => sum + abilityBuyCost(abilities[k]), 0) - 10;
}

// —— 属性成长模型（购点基础值 + 等级成长）的统一出口 ——

/** 购点预算 / 购点面板使用的数值：不含升级成长 */
export function purchaseAbilities(c: Character): Record<AbilityKey, number> {
  return c.abilityBase ?? c.abilities;
}

/**
 * 按「购点基础值 + 成长记录 + 当前等级」重算最终属性。
 * 等级变化、成长记录编辑、导入迁移之后都必须过这里，保证三处口径一致。
 */
export function syncAbilityScores(c: Character): Character {
  const level = clampLevel(c.level);
  // 基础值一律收敛到 8–30 的整数；缺字段时用 10 兜底（不能用含成长的 abilities 兜底，否则会重复加成）
  const ten = { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10 };
  const base = normAbilityScores(c.abilityBase ?? c.abilities, ten);
  const growth = normAbilityGrowth(c.abilityGrowth);
  return {
    ...c,
    level,
    abilityBase: base,
    abilityGrowth: growth,
    abilities: deriveAbilityScores(base, growth, level),
  };
}

/**
 * 写等级（已含成长重算）：升级只解锁新的成长等级，**不预选**任何两项；
 * 玩家在升级弹窗或「升级增值管理」里点选后才计入属性。
 * 降级只让高等级成长暂时不生效，记录仍保留，升回去自动恢复。
 */
export function applyCharacterLevel(c: Character, level: number): Character {
  const lv = clampLevel(level);
  return syncAbilityScores({ ...c, level: lv });
}
