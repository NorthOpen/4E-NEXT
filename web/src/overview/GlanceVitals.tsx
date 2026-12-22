// 速览页「生命」分区：当前生命值 / 临时生命值 / 回复力 / 回气 / 死亡豁免 / 抗力与豁免。
// 全部写回人物页同一份字段（hpNow / tempHp / glance / resistances / saveBonuses），两页实时一致。
import { useState, type Dispatch, type SetStateAction } from "react";
import { fmtResist, fmtSaveBonus, type Character } from "../sheet/character";
import type { GlanceData } from "./derive";
import { FilledButton, FilledTonalButton, IconButton, OutlinedTextField } from "../components/md";
import { GlancePips, GlanceZone, fmtMod } from "./ui";

interface Props {
  char: Character;
  setChar: Dispatch<SetStateAction<Character>>;
  d: GlanceData;
}

const QUICK = [1, 5, 10];

export default function GlanceVitals({ char, setChar, d }: Props) {
  const [amount, setAmount] = useState("");

  const hpCur = char.hpNow?.max ?? d.maxHp;
  const temp = char.tempHp ?? 0;
  const surgesCur = char.hpNow?.surges ?? d.surges;
  const surgeTemp = char.glance.surgeTemp;
  const healPerSurge = Math.max(0, d.surgeValue + surgeTemp);
  const dying = hpCur <= 0;
  const bloodied = !dying && hpCur <= d.bloodied;
  const state = dying ? "濒死" : bloodied ? "重伤" : "健康";
  const pct = Math.max(0, Math.min(100, d.maxHp > 0 ? (hpCur / d.maxHp) * 100 : 0));
  const tempPct = Math.max(0, Math.min(100 - pct, d.maxHp > 0 ? (temp / d.maxHp) * 100 : 0));

  // 受到伤害：先扣临时生命值，再扣生命值（4E 规则）；生命值可为负，最低到 −生命上限
  function hurt(n: number) {
    if (n <= 0) return;
    setChar((p) => {
      const t = p.tempHp ?? 0;
      const absorbed = Math.min(t, n);
      const cur = p.hpNow?.max ?? d.maxHp;
      return {
        ...p,
        tempHp: t - absorbed,
        hpNow: { ...(p.hpNow ?? {}), max: Math.max(-d.maxHp, cur - (n - absorbed)) },
      };
    });
  }

  // 治疗：生命值为负时先归零再加（4E 规则），并清空死亡豁免失败记录
  function heal(n: number) {
    if (n <= 0) return;
    setChar((p) => {
      const cur = p.hpNow?.max ?? d.maxHp;
      const next = Math.min(d.maxHp, Math.max(0, cur) + n);
      return {
        ...p,
        hpNow: { ...(p.hpNow ?? {}), max: next },
        glance: { ...p.glance, deathFails: next > 0 ? 0 : p.glance.deathFails },
      };
    });
  }

  // 使用一次回复力：回复力 −1，生命值 +（回复值 + 临时回复值）；回气额外记一次「本次遭遇已用」
  function spendSurge(secondWind: boolean) {
    setChar((p) => {
      const cur = p.hpNow?.surges ?? d.surges;
      if (cur <= 0) return p;
      const hp = p.hpNow?.max ?? d.maxHp;
      const next = Math.min(d.maxHp, Math.max(0, hp) + Math.max(0, d.surgeValue + p.glance.surgeTemp));
      return {
        ...p,
        hpNow: { ...(p.hpNow ?? {}), surges: cur - 1, max: next },
        glance: {
          ...p.glance,
          deathFails: 0,
          secondWind: secondWind ? true : p.glance.secondWind,
          // 回气：在你下回合开始前所有防御 +2，四项临时加值各自 +2
          defTemp: secondWind
            ? {
                ac: p.glance.defTemp.ac + 2,
                fort: p.glance.defTemp.fort + 2,
                ref: p.glance.defTemp.ref + 2,
                will: p.glance.defTemp.will + 2,
              }
            : p.glance.defTemp,
        },
      };
    });
  }

  const custom = Math.max(0, Math.floor(Number(amount) || 0));

  return (
    <GlanceZone
      label="生命"
      className={"z-vit" + (dying ? " is-dying" : bloodied ? " is-bloodied" : "")}
      meta={<span className={"gl-state gl-state-" + (dying ? "dying" : bloodied ? "bloodied" : "ok")}>{state}</span>}
    >
      <div className="gl-hp-num">
        <span className="gl-hp-cur">{hpCur}</span>
        <span className="gl-hp-max">/ {d.maxHp}</span>
        {temp > 0 && <span className="gl-hp-temp">临时 +{temp}</span>}
        <FilledTonalButton
          className="gl-md-btn gl-hp-sw"
          disabled={surgesCur <= 0 || char.glance.secondWind}
          title={char.glance.secondWind ? "本次遭遇已用过回气，短休后恢复" : "消耗一次回复力：回血并在下回合开始前获得 +2 全防御"}
          onClick={() => spendSurge(true)}
        >
          {char.glance.secondWind ? "回气（已用）" : "回气"}
        </FilledTonalButton>
      </div>
      <div className="gl-hp-bar" title={"重伤线 " + d.bloodied}>
        <div className="gl-hp-fill" style={{ width: pct + "%" }} />
        {tempPct > 0 && <div className="gl-hp-tempfill" style={{ width: tempPct + "%" }} />}
        <span className="gl-hp-mark" />
      </div>

      {/* 自定义伤害/治疗：顺序为「数值 → 受伤 → 治疗 → 快捷胶囊」。
          单栏全宽时四组并排一行；双栏/窄屏放不下时，整块快捷胶囊移到治疗下面另起一行。
          快捷胶囊与「受伤 / 治疗」同高（40dp），看起来属于同一组控件。 */}
      <div className="gl-hp-pad">
        <OutlinedTextField
          className="gl-amount-field"
          type="number"
          min="0"
          inputMode="numeric"
          noSpinner
          label="数值"
          value={amount}
          onInput={(e) => setAmount((e.target as HTMLInputElement).value ?? "")}
        />
        <FilledTonalButton className="gl-apply-btn danger" disabled={custom <= 0} onClick={() => { hurt(custom); setAmount(""); }}>受伤</FilledTonalButton>
        <FilledTonalButton className="gl-apply-btn" disabled={custom <= 0} onClick={() => { heal(custom); setAmount(""); }}>治疗</FilledTonalButton>
        <div className="gl-hp-quick">
          <div className="md3-seg hurt" role="group" aria-label="快捷扣血">
            {QUICK.map((n) => (
              <button key={n} type="button" className="md3-seg-btn" onClick={() => hurt(n)}>−{n}</button>
            ))}
          </div>
          <div className="md3-seg heal" role="group" aria-label="快捷回血">
            {QUICK.map((n) => (
              <button key={n} type="button" className="md3-seg-btn" onClick={() => heal(n)}>＋{n}</button>
            ))}
          </div>
        </div>
      </div>

<div className="gl-line">
        <span className="gl-line-label">临时生命值</span>
        <div className="gl-stepper" title="受伤时先扣临时生命值；休整后清零">
          <IconButton className="gl-icon-btn" aria-label="临时生命值 −1" disabled={temp <= 0} onClick={() => setChar((p) => ({ ...p, tempHp: Math.max(0, (p.tempHp ?? 0) - 1) }))}>
            <span className="material-symbols-outlined">remove</span>
          </IconButton>
          <input
            className="gl-plain-num"
            type="number"
            min={0}
            aria-label="临时生命值"
            value={temp}
            onChange={(e) => setChar((p) => ({ ...p, tempHp: Math.max(0, Math.floor(Number(e.target.value) || 0)) }))}
          />
          <IconButton className="gl-icon-btn" aria-label="临时生命值 +1" onClick={() => setChar((p) => ({ ...p, tempHp: Math.max(0, (p.tempHp ?? 0) + 1) }))}>
            <span className="material-symbols-outlined">add</span>
          </IconButton>
        </div>
      </div>

      <div className="gl-line">
        <span className="gl-line-label">回复力</span>
        <span className="gl-surge-num"><b>{surgesCur}</b> / {d.surges}</span>
        <GlancePips total={d.surges} filled={surgesCur} label="回复力" onPick={(n) => setChar((p) => ({ ...p, hpNow: { ...(p.hpNow ?? {}), surges: Math.max(0, Math.min(d.surges, n)) } }))} />
        {/* 「使用回复力」和「临时回复值」整组另起一行：回复力数值 / 圆点一多，按钮会把
            「临时回复值」的标签挤到上一行行尾、步进器掉到下一行，看着像在调别的数。
            两个子块一起换行，第二行是「按钮 + 临时回复值（标签 与 步进器不可拆开）」。 */}
        <span className="gl-surge-actions">
          <FilledButton className="gl-md-btn" disabled={surgesCur <= 0} onClick={() => spendSurge(false)} title={surgeTemp !== 0 ? "回复值 " + d.surgeValue + " ＋临时 " + fmtMod(surgeTemp) : "回复值 " + d.surgeValue}>
            使用回复力 ＋{healPerSurge}
          </FilledButton>
          {/* 临时回复值自成一组：标签必须跟步进器走，任何时候都不许拆到两行 */}
          <span className="gl-line-group">
            <span className="gl-line-label">临时回复值</span>
            <div className="gl-stepper" title="每次花掉回复力时额外回复的生命值（治疗药水、督军激励等短时效果）；休整后清零">
              <IconButton className="gl-icon-btn" aria-label="临时回复值 −1" onClick={() => setChar((p) => ({ ...p, glance: { ...p.glance, surgeTemp: Math.max(-50, p.glance.surgeTemp - 1) } }))}>
                <span className="material-symbols-outlined">remove</span>
              </IconButton>
              <input
                className="gl-plain-num"
                type="number"
                aria-label="临时回复值"
                value={surgeTemp}
                onChange={(e) => setChar((p) => ({ ...p, glance: { ...p.glance, surgeTemp: Math.max(-50, Math.min(50, Math.floor(Number(e.target.value) || 0))) } }))}
              />
              <IconButton className="gl-icon-btn" aria-label="临时回复值 +1" onClick={() => setChar((p) => ({ ...p, glance: { ...p.glance, surgeTemp: Math.min(50, p.glance.surgeTemp + 1) } }))}>
                <span className="material-symbols-outlined">add</span>
              </IconButton>
            </div>
          </span>
        </span>
      </div>

      {dying && (
        <div className="gl-line death">
          <span className="gl-line-label">累积死亡豁免失败</span>
          <GlancePips total={3} filled={char.glance.deathFails} tone="death" label="累积死亡豁免失败" onPick={(n) => setChar((p) => ({ ...p, glance: { ...p.glance, deathFails: Math.min(3, n) } }))} />
          <span className="gl-line-hint danger">
            {char.glance.deathFails >= 3 ? "您已阵亡" : "警告：若生命值降低至 −" + d.bloodied + "，您将阵亡"}
          </span>
        </div>
      )}

      {/* 抗力与豁免：与人物页生命板块同一份手记，这里只做展示（和其它速览分区一样，改的是人物页）。
          没有记录时整块不出现 —— 空的两行「—」在速览页只是占地方。 */}
      <GlanceResistSaves char={char} />
    </GlanceZone>
  );
}

/**
 * 抗力与豁免（速览页版，只读）：两行「标签 + 胶囊」，与人物页那一栏同构，
 * 但按速览页的 HUD 密度取值（12px / 26dp）。没有记录时返回 null。
 */
function GlanceResistSaves({ char }: { char: Character }) {
  const resists = (char.resistances ?? []).filter((r) => r.type.trim() !== "");
  const saves = (char.saveBonuses ?? []).filter((s) => s.label.trim() !== "");
  if (resists.length === 0 && saves.length === 0) return null;
  return (
    <div className="gl-rs">
      <div className="gl-line">
        <span className="gl-line-label">抗力</span>
        <div className="gl-rs-tags">
          {resists.length === 0 ? (
            <span className="gl-rs-none">—</span>
          ) : (
            resists.map((r, i) => (
              <span key={i} className="gl-rs-pill" title={"伤害抗力：" + fmtResist(r)}>
                <span className="gl-rs-k">{r.type}</span>
                <b>{r.value}</b>
              </span>
            ))
          )}
        </div>
      </div>
      <div className="gl-line">
        <span className="gl-line-label">豁免</span>
        <div className="gl-rs-tags">
          {saves.length === 0 ? (
            <span className="gl-rs-none">—</span>
          ) : (
            saves.map((s, i) => (
              <span key={i} className="gl-rs-pill save" title={"豁免检定：" + fmtSaveBonus(s)}>
                <span className="gl-rs-k">{s.label}</span>
                <b>{fmtMod(s.value)}</b>
              </span>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
