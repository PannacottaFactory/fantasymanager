import { useRef, useState } from 'react';
import { fxLayer } from '../../fx/FxLayer.tsx';
import type { TargetPriority } from '../../../data/schema.ts';
import type { Combat } from '../../../engine/combat/combat.ts';
import { aiBreakDecision, DEFAULT_AI_STYLE, readTarget } from '../../../engine/combat/decisions.ts';
import { elementMultiplier, hpFraction, staminaFraction } from '../../../engine/combat/formulas.ts';
import { levelOfAbility } from '../../../engine/progression/levels.ts';
import { ABILITIES } from '../../../data/abilities.ts';
import { KindIcon } from '../../components/AbilityCard.tsx';
import type { BreakDecision, Combatant, SubstitutionDecision } from '../../../engine/combat/types.ts';
import type { Aggression, Stance, TeamOrders } from '../../../engine/model.ts';
import { abilityText, roleText, speciesName } from '../../../engine/text/localize.ts';
import { Bar, Crest, ElementDots, Modal } from '../../components/common.tsx';
import { hpColor, moraleKey, moraleColor } from '../../format.ts';
import { useT } from '../../i18n/index.ts';
import { RoleLabel, UiIcon } from '../../icons/Icon.tsx';
import { breakSituation, readTalk } from '../../../engine/combat/talks.ts';
import { TalkPicker } from '../../components/TeamTalk.tsx';
import { ROLE_IDS } from '../../../data/roles.ts';
import { SPECIES } from '../../../data/species.ts';
import type { Line, RoleId } from '../../../data/schema.ts';

const TARGETS: TargetPriority[] = ['nearest', 'weakest', 'strongest', 'casters', 'threat'];

interface Props {
  combat: Combat;
  onResume: (d: BreakDecision) => void;
}

/** Manager decisions at a break: substitutions, team orders, individual stances. */
export function BreakPanel({ combat, onResume }: Props) {
  const { t } = useT();
  const side = 0;
  const cfg = combat.cfg;
  const subsLeft = cfg.match.maxSubstitutions - combat.sides[side].subsUsed;
  const mine = combat.combatants.filter((c) => c.side === side && !c.replaced && c.state !== 'bench' && c.state !== 'withdrawn');
  const bench = combat.bench(side);
  const [subs, setSubs] = useState<SubstitutionDecision[]>([]);
  const [talkAdvice] = useState(() => readTalk(breakSituation(combat, side)));
  // No talk yet (test arena): the assistant's is proposed.
  const [orders, setOrders] = useState<TeamOrders>(() => ({ ...combat.sides[side].orders, talk: combat.sides[side].orders.talk ?? talkAdvice.talk }));
  const [stances, setStances] = useState<Record<string, Stance>>(() => Object.fromEntries(mine.map((c) => [c.id, c.stance])));

  const outIds = new Set(subs.map((s) => s.outId));
  const inIds = new Set(subs.map((s) => s.inId));
  const adviceBtn = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const suggest = () => {
    // The assistant reads the visible line-up (target) but, like you, cannot see the opponent's approach.
    const d = aiBreakDecision(combat, side, DEFAULT_AI_STYLE);
    setSubs(d.substitutions ?? []);
    setOrders({ ...(d.orders ?? orders), target: readTarget(combat, side) });
    // Flourish (display only): the button glows and sweeps, sparkles, the orders and rows light up.
    const r = adviceBtn.current?.getBoundingClientRect();
    if (r) fxLayer()?.sparkle(r.left + r.width / 2, r.top + r.height / 2, true);
    for (const [el, cls, ms] of [
      [adviceBtn.current, 'cast', 1000],
      [body.current, 'auto-picked', 1300],
    ] as const) {
      if (!el) continue;
      el.classList.remove(cls);
      void el.offsetWidth;
      el.classList.add(cls);
      window.setTimeout(() => el.classList.remove(cls), ms);
    }
  };
  const toggleOut = (id: string) => {
    if (outIds.has(id)) setSubs(subs.filter((s) => s.outId !== id));
    else {
      const free = bench.find((b) => !inIds.has(b.id));
      if (free && subs.length < subsLeft) setSubs([...subs, { outId: id, inId: free.id }]);
    }
  };
  // Another creature comes on: its role and order are its own again (the line chosen stays).
  const setIn = (outId: string, inId: string) => setSubs(subs.map((s) => (s.outId === outId ? { outId, inId, line: s.line } : s)));
  const patchSub = (outId: string, p: Partial<SubstitutionDecision>) => setSubs(subs.map((s) => (s.outId === outId ? { ...s, ...p } : s)));
  const resume = () => {
    const stanceChanges = Object.entries(stances)
      .filter(([id, st]) => combat.get(id).stance !== st && !outIds.has(id))
      .map(([id, stance]) => ({ id, stance }));
    onResume({ substitutions: subs, orders, stanceChanges });
  };

  const ours = combat.teamHealth(0);
  const theirs = combat.teamHealth(1);
  const stateTag = (s: string) => (s === 'ko' ? t('tag.ko') : s === 'fled' ? t('tag.fled') : s.toUpperCase());
  // Looking at the field: the window gives way to a small bar; the choices made so far stay (same component).
  const [peek, setPeek] = useState(false);

  // A clear shield over the page: the field can be looked at, nothing else can be clicked.
  if (peek)
    return (
      <>
        <div className="peek-shield" aria-hidden="true" onMouseDown={(e) => e.preventDefault()} />
        <div className="break-peek" role="dialog" aria-label={t('break.title', { n: combat.round })}>
          <span className="break-peek-ico">
            <UiIcon name="scout" size="1.5rem" />
          </span>
          <span className="break-peek-text">
            <b>{t('break.title', { n: combat.round })}</b>
            <small>{t('break.peekBar')}</small>
          </span>
          <button className="btn primary" onClick={() => setPeek(false)} autoFocus>
            {t('break.back')} ▶
          </button>
        </div>
      </>
    );

  return (
    <Modal
      title={t('break.title', { n: combat.round })}
      onClose={resume}
      locked
      wide
      className="break-dialog"
      actions={
        <>
          <button className="btn small peek-btn" onClick={() => setPeek(true)} title={t('break.peek.title')}>
            <UiIcon name="scout" /> {t('break.peek')}
          </button>
          <button ref={adviceBtn} className="btn small assistant-btn" onClick={suggest} title={t('break.advice.title')}>
            <UiIcon name="talk-assistant" /> {t('break.advice')}
          </button>
          <button className="btn primary" onClick={resume} data-tip="break">
            {t('break.resume')} ▶
          </button>
        </>
      }
    >
      <div className="stack" ref={body}>
        <div className="row muted" style={{ fontSize: '0.929rem' }}>
          {t('break.teamHealth')} <b className="home-text">{Math.round(ours * 100)} %</b> {t('common.vs')} <b className="away-text">{Math.round(theirs * 100)} %</b>
          <span className="spacer" />
          {t('break.subsLeft')} <b>{subsLeft - subs.length}</b>
        </div>
        <div className="row wrap break-orders" style={{ gap: 14 }}>
          <label className="field">
            <span title={t('orders.approach.title')}>{t('orders.approach')} ⓘ</span>
            <select value={orders.aggression} onChange={(e) => setOrders({ ...orders, aggression: e.target.value as Aggression })}>
              <option value="cautious">{t('orders.cautious')}</option>
              <option value="balanced">{t('orders.balanced')}</option>
              <option value="aggressive">{t('orders.aggressive')}</option>
            </select>
          </label>
          <AscendancyHint />
          <label className="field">
            {t('orders.target')}
            <select value={orders.target} onChange={(e) => setOrders({ ...orders, target: e.target.value as TargetPriority })}>
              {TARGETS.map((x) => (
                <option key={x} value={x}>
                  {t(`target.${x}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="break-talk">
          <h4>{t('talk.heading')}</h4>
          <TalkPicker value={orders.talk} advice={talkAdvice} onChange={(talk) => setOrders({ ...orders, talk: talk ?? talkAdvice.talk })} />
        </div>
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>{t('col.creature')}</th>
                <th>{t('col.role')}</th>
                <th>{t('col.health')}</th>
                <th>{t('col.stamina')}</th>
                <th>{t('col.morale')}</th>
                <th title={t('col.orders.title')}>{t('col.orders')}</th>
                <th>{t('col.substitute')}</th>
              </tr>
            </thead>
            <tbody>
              {mine.map((c) => {
                const down = c.state !== 'active';
                const sub = subs.find((s) => s.outId === c.id);
                return (
                  <tr key={c.id} className={`${down ? 'dim' : ''} ${c.state === 'ko' ? 'ko-row' : ''} ${sub ? 'swap-row' : ''}`}>
                    <td>
                      <span className="row" style={{ gap: 6 }}>
                        <Crest speciesId={c.speciesId} name={c.name} /> {c.name} {down && <span className="tag">{stateTag(c.state)}</span>}
                      </span>
                    </td>
                    <td>
                      <RoleLabel role={c.role} />
                    </td>
                    <td style={{ width: 100 }}>
                      <Bar value={c.hp} max={c.maxHp} color={hpColor(hpFraction(c))} title={`${Math.round(c.hp)}/${c.maxHp}`} />
                    </td>
                    <td style={{ width: 84 }}>
                      <Bar value={c.stamina} max={c.maxStamina} color="var(--stamina)" title={`${Math.round(staminaFraction(c) * 100)} %`} />
                    </td>
                    <td style={{ color: down ? undefined : moraleColor(c.morale) }}>{down ? '—' : t(moraleKey(c.morale))}</td>
                    <td>
                      {!down && <StanceSelect disabled={!!sub} value={stances[c.id] ?? c.stance} onChange={(st) => setStances({ ...stances, [c.id]: st })} />}
                    </td>
                    <td className="sub-td">
                      <span className="sub-cell">
                        {sub ? (
                          <>
                            <IncomingLine
                              c={combat.get(sub.inId)}
                              sub={sub}
                              choices={bench.filter((b) => b.id === sub.inId || !inIds.has(b.id))}
                              onIn={(inId) => setIn(c.id, inId)}
                              onStance={(stance) => patchSub(c.id, { stance })}
                            />
                            <button className="btn small sub-cancel" onClick={() => toggleOut(c.id)} title={t('break.cancelSub.title')} aria-label={t('break.cancelSub')}>
                              ✕
                            </button>
                          </>
                        ) : (
                          <button className="btn small" disabled={subs.length >= subsLeft || bench.length <= subs.length} onClick={() => toggleOut(c.id)}>
                            {t('break.replace')}
                          </button>
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {bench.length === 0 && <div className="muted">{t('break.noBench')}</div>}

        {bench.length > 0 && (
          <div>
            <h4 style={{ margin: '4px 0 6px' }}>{t('break.benchTitle')}</h4>
            <div className="bench-cards">
              {bench.map((b) => {
                const sub = subs.find((x) => x.inId === b.id);
                return (
                  <BenchCard
                    key={b.id}
                    c={b}
                    foes={combat.active(1)}
                    cfg={cfg}
                    sub={sub ?? null}
                    outLine={sub ? combat.get(sub.outId).line : null}
                    options={mine.filter((m) => !outIds.has(m.id) || subs.find((x) => x.outId === m.id)?.inId === b.id)}
                    canAdd={!!sub || subs.length < subsLeft}
                    onPick={(outId) => {
                      const rest = subs.filter((x) => x.inId !== b.id && x.outId !== outId);
                      // Same substitute for another creature: its role and order stay, the line follows the new spot.
                      setSubs(outId ? [...rest, { outId, inId: b.id, role: sub?.role, stance: sub?.stance }] : rest);
                    }}
                    onPatch={(p) => sub && patchSub(sub.outId, p)}
                  />
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

/**
 * The substitute on the line of the creature it replaces, with the same basics (crest, role, health, stamina, morale,
 * order): read left to right, the row is the swap; read top to bottom, the column is the team after the break.
 */
function IncomingLine({
  c,
  sub,
  choices,
  onIn,
  onStance,
}: {
  c: Combatant;
  sub: SubstitutionDecision;
  choices: Combatant[];
  onIn: (inId: string) => void;
  onStance: (s: Stance) => void;
}) {
  const { t } = useT();
  const role = sub.role ?? c.role;
  const natural = SPECIES[c.speciesId]?.roles ?? [];
  return (
    <span className="sub-in-line">
      <span className="swap-arrow" aria-label={t('break.replacedBy')}>→</span>
      <Crest speciesId={c.speciesId} name={c.name} />
      <select className="compact sub-in-name" title={t('break.subIn.title')} value={sub.inId} onChange={(e) => onIn(e.target.value)}>
        {choices.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
      <span className="sub-in-role">
        <RoleLabel role={role} short />
        {!natural.includes(role) && (
          <span className="tag bad" title={t('break.offRole.title')}>
            {t('break.offRole')}
          </span>
        )}
      </span>
      <span className="sub-in-bar" title={`${t('col.health')} ${Math.round(c.hp)}/${c.maxHp}`}>
        <Bar value={c.hp} max={c.maxHp} color={hpColor(hpFraction(c))} />
      </span>
      <span className="sub-in-bar" title={`${t('col.stamina')} ${Math.round(staminaFraction(c) * 100)} %`}>
        <Bar value={c.stamina} max={c.maxStamina} color="var(--stamina)" />
      </span>
      <span className="sub-in-morale" style={{ color: moraleColor(c.morale) }}>
        {t(moraleKey(c.morale))}
      </span>
      <StanceSelect className="incoming" title={t('break.subStance.title')} value={sub.stance ?? c.stance} onChange={onStance} />
    </span>
  );
}

/** The approach cycle as a reminder: the opponent's approach stays hidden, you have to guess it. */
function AscendancyHint() {
  const { t } = useT();
  return (
    <span className="muted break-hint" title={`${t('break.hiddenApproach')}\n${t('orders.ascendancy.title')}`}>
      {t('break.hiddenApproachShort')} ⓘ
    </span>
  );
}

function StanceSelect({ value, onChange, className, title, disabled }: { value: Stance; onChange: (s: Stance) => void; className?: string; title?: string; disabled?: boolean }) {
  const { t } = useT();
  return (
    <select className={`compact ${className ?? ''}`} title={title} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as Stance)}>
      <option value="normal">{t('stance.normal')}</option>
      <option value="conserve">{t('stance.conserve')}</option>
      <option value="allOut">{t('stance.allOut')}</option>
    </select>
  );
}

/**
 * A substitute at a break, kept short so the bench fits without scrolling: who it is, what it brings (health, morale,
 * fatigue, element match-ups as the crests of the creatures still standing, abilities), then who it replaces and,
 * once chosen, the role, line and order it comes on with.
 */
function BenchCard({
  c,
  foes,
  cfg,
  sub,
  outLine,
  options,
  canAdd,
  onPick,
  onPatch,
}: {
  c: Combatant;
  foes: Combatant[];
  cfg: Combat['cfg'];
  sub: SubstitutionDecision | null;
  outLine: Line | null;
  options: Combatant[];
  canAdd: boolean;
  onPick: (outId: string | null) => void;
  onPatch: (p: Partial<SubstitutionDecision>) => void;
}) {
  const { t, lang } = useT();
  const strong = foes.filter((f) => c.elements.some((e) => elementMultiplier(e, f.elements, cfg) > 1));
  const weak = foes.filter((f) => f.elements.some((e) => elementMultiplier(e, c.elements, cfg) > 1));
  const fatigue = Math.round(c.preFatigue);
  const role = sub?.role ?? c.role;
  const natural = SPECIES[c.speciesId]?.roles ?? [];
  const tired = c.stamina < c.maxStamina * 0.99;
  const subOut = sub ? (options.find((o) => o.id === sub.outId) ?? null) : null;
  return (
    <div className={`bench-card ${sub ? 'chosen' : ''}`}>
      {subOut && (
        <div className="bc-swap">
          <span className="tag good">{t('break.comesOn')}</span> {t('break.replacesShort')} <Crest speciesId={subOut.speciesId} name={subOut.name} size={18} /> <b className="ellipsis">{subOut.name}</b>
        </div>
      )}
      <div className="bc-head">
        <Crest speciesId={c.speciesId} name={c.name} size={30} />
        <div className="bc-id">
          <b className="ellipsis">{c.name}</b>
          <small className="muted ellipsis">
            <ElementDots speciesId={c.speciesId} /> {speciesName(c.speciesId, lang)} · {t('break.level', { n: levelOfAbility(c.ability, cfg) })}
          </small>
        </div>
        <span className="bc-role">
          <RoleLabel role={role} />
          {!natural.includes(role) && (
            <span className="tag bad" title={t('break.offRole.title')}>
              {t('break.offRole')}
            </span>
          )}
        </span>
      </div>
      <div className="bc-line">
        <span>{t('break.hpStats', { hp: c.maxHp })}</span>
        <span style={{ color: moraleColor(c.morale) }}>{t(moraleKey(c.morale))}</span>
        {fatigue > 0 && <span className="warn-text">{t('break.fatigue', { n: fatigue })}</span>}
      </div>
      {tired && <Bar thin value={c.stamina} max={c.maxStamina} color="var(--stamina)" title={`${t('col.stamina')} ${Math.round(staminaFraction(c) * 100)} %`} />}
      {(strong.length > 0 || weak.length > 0) && (
        <div className="bc-matchup">
          {strong.length > 0 && (
            <span className="good-text" title={t('break.strongVs', { names: strong.map((f) => f.name).join(', ') })}>
              ▲
              {strong.map((f) => (
                <Crest key={f.id} speciesId={f.speciesId} name={f.name} size={18} />
              ))}
            </span>
          )}
          {weak.length > 0 && (
            <span className="bad-text" title={t('break.weakVs', { names: weak.map((f) => f.name).join(', ') })}>
              ▼
              {weak.map((f) => (
                <Crest key={f.id} speciesId={f.speciesId} name={f.name} size={18} />
              ))}
            </span>
          )}
        </div>
      )}
      <div className="bc-abilities">
        {c.abilities.slice(0, 5).map((a) => (
          <span key={a} title={abilityText(a, lang).description}>
            {ABILITIES[a] && <KindIcon kind={ABILITIES[a]!.kind} />} {abilityText(a, lang).name}
          </span>
        ))}
      </div>
      <div className="bc-enter">
        <label className="bc-field wide">
          <span className="muted">{t('break.enterFor')}</span>
          <select className="compact" value={sub?.outId ?? ''} disabled={!canAdd} onChange={(e) => onPick(e.target.value || null)}>
            <option value="">{t('break.stayBench')}</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name} ({roleText(o.role, lang).name}, {Math.round(hpFraction(o) * 100)} %{o.state !== 'active' ? `, ${o.state.toUpperCase()}` : ''})
              </option>
            ))}
          </select>
        </label>
        {sub && (
          <>
            <label className="bc-field" title={t('break.subRole.title')}>
              <span className="muted">{t('col.role')}</span>
              <select className="compact" value={role} onChange={(e) => onPatch({ role: e.target.value as RoleId })}>
                {ROLE_IDS.map((r) => (
                  <option key={r} value={r}>
                    {roleText(r, lang).name}
                    {natural.includes(r) ? '' : ` (${t('break.offRole')})`}
                  </option>
                ))}
              </select>
            </label>
            <label className="bc-field" title={t('break.subLine.title')}>
              <span className="muted">{t('col.line')}</span>
              <select className="compact" value={sub.line ?? outLine ?? 'front'} onChange={(e) => onPatch({ line: e.target.value as Line })}>
                <option value="front">{t('line.front')}</option>
                <option value="back">{t('line.back')}</option>
              </select>
            </label>
            <label className="bc-field" title={t('break.subStance.title')}>
              <span className="muted">{t('col.orders')}</span>
              <StanceSelect value={sub.stance ?? c.stance} onChange={(stance) => onPatch({ stance })} />
            </label>
          </>
        )}
      </div>
    </div>
  );
}
