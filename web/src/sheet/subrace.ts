import type { Entry } from "../data/types";
import { parseSubraceInfo } from "../lib/wikirender";
import { parseRaceAbilities, racialBonus, SKILL_TABLE, type Character } from "./character";

type Selection = Pick<Character,"subraceId"|"subraceBenefits"|"raceAbility2Choice">;

// 整行替换，不改写玩家的基础种族属性选择。
export function raceAdjustments(base: Entry|undefined, races: Entry[], char: Selection) {
  const sub = char.subraceId && races.find(r=>r.id===char.subraceId);
  const info = sub ? parseSubraceInfo(sub.sourceText) : undefined;
  const benefits = base && info && (info.baseRaceName===base.id ||
    info.baseRaceName===[base.name,base.nameEn].filter(Boolean).join(" ")) ? info.benefits : [];
  const options = new Map<string,{title:string;active:boolean;value:string}>();
  let effective: Pick<Entry,"abilityOne"|"abilityTwo">|undefined = base;
  let skills: Record<string,number>|undefined;
  for (const {title,body} of benefits) {
    const active = char.subraceBenefits?.[title] !== false;
    const effect = body.split(/增益[：:]/).pop() ?? "";
    if (/替代(?:标准[^。\n]*?的|「)属性调整/.test(effect)) {
      const names = Array.from(effect.matchAll(/[+＋]\s*2\s*(力量|体质|敏捷|智力|感知|魅力)/g),m=>m[1]);
      if(names.length!==2 || names[0]===names[1] || effect.includes("或")) continue;
      options.set("属性调整",{title,active,value:names.map(n=>"+2"+n).join("，")});
      if(active) effective={abilityOne:names[0],abilityTwo:names[1]};
    } else if (/替代(?:标准[^。\n]*?的|「)技能奖励/.test(effect)) {
      const m=effect.match(/在([^。\n]+?)检定上获得[+＋](\d+)加值/);
      if(!m) continue;
      const names=m[1].split(/[和与、，,]/).map(n=>n.trim());
      if(names.some(n=>!SKILL_TABLE.some(s=>s.name===n))) continue;
      options.set("技能奖励",{title,active,value:names.map(n=>"+"+m[2]+n).join("，")});
      if(active) skills=Object.fromEntries(names.map(n=>[n,Number(m[2])]));
    }
  }
  const abilities=parseRaceAbilities(effective);
  const choice=char.raceAbility2Choice && abilities.two.includes(char.raceAbility2Choice)
    ? char.raceAbility2Choice : abilities.two[0];
  return {abilities,choice,bonus:racialBonus(effective,choice),skills,options};
}
