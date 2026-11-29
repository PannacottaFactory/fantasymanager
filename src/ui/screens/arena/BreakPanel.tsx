import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { fxLayer } from '../../fx/FxLayer.tsx';
import type { TargetPriority } from '../../../data/schema.ts';
import type { Combat } from '../../../engine/combat/combat.ts';
import { aiBreakDecision, DEFAULT_AI_STYLE, readTarget } from '../../../engine/combat/decisions.ts';
import { elementMultiplier, hpFraction, staminaFraction } from '../../../engine/combat/formulas.ts';
import { levelOfAbility } from '../../../engine/progression/levels.ts';
import { ABILITIES } from '../../../data/abilities.ts';
import { KindIcon, abilityColor } from '../../components/AbilityCard.tsx';
import { useRowDrag } from '../../components/rowDrag.ts';
import type { BreakDecision, Combatant, SubstitutionDecision } from '../../../engine/combat/types.ts';
import type { Aggression, Stance, TeamOrders } from '../../../engine/model.ts';
import { abilityText, roleText, speciesName } from '../../../engine/text/localize.ts';
import { Bar, Crest, ElementDots, FATIGUE_SLIVER, Modal } from '../../components/common.tsx';
import { fatigueColor, hpColor, moraleKey, moraleColor } from '../../format.ts';
import { useT } from '../../i18n/index.ts';
import { RoleIcon, RoleLabel, SpeciesIcon, UiIcon } from '../../icons/Icon.tsx';
import { breakSituation, readTalk } from '../../../engine/combat/talks.ts';
import { TalkPicker } from '../../components/TeamTalk.tsx';
import { ROLE_IDS } from '../../../data/roles.ts';
import { SPECIES } from '../../../data/species.ts';
import type { Line, RoleId } from '../../../data/schema.ts';

const TARGETS: TargetPriority[] = ['nearest', 'weakest', 'strongest', 'casters', 'threat'];

type DropGroup = 'field' | 'bench';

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
  /** A substitute comes on for a creature (null = stays on the bench). Its role and order stay; the line follows the new spot. */
  const bringOn = (inId: string, outId: string | null) => {
    const sub = subs.find((x) => x.inId === inId);
    if (outId && sub?.outId === outId) return;
    const rest = subs.filter((x) => x.inId !== inId && x.outId !== outId);
    if (outId && rest.length >= subsLeft) return;
    setSubs(outId ? [...rest, { outId, inId, role: sub?.role, stance: sub?.stance }] : rest);
  };
  // As in Tactics, rows are dragged: a substitute onto the creature it replaces, or the other way round.
  const isSub = (id: string) => bench.some((b) => b.id === id);
  const { drag, start } = useRowDrag<DropGroup>((id, to) => {
    if (!to.row || isSub(id) === isSub(to.row)) return;
    if (isSub(id)) bringOn(id, to.row);
    else bringOn(to.row, id);
  });
  const dragFrom: DropGroup | null = drag ? (isSub(drag.id) ? 'bench' : 'field') : null;
  const dragClass = (id: string, group: DropGroup) =>
    `${bench.length > 0 ? 'drag-row' : ''} ${drag?.id === id ? 'dragging' : ''} ${drag?.row === id && dragFrom !== group ? 'drop-over' : ''}`;
  const dropClass = (group: DropGroup) => (drag && dragFrom !== group ? 'drop-target' : '');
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
            <tbody className={`group grp-starter ${dropClass('field')}`} data-drop-group="field">
              {mine.map((c) => {
                const down = c.state !== 'active';
                const sub = subs.find((s) => s.outId === c.id);
                return (
                  <tr
                    key={c.id}
                    data-row-id={c.id}
                    onPointerDown={bench.length > 0 ? (e) => start(e, c.id) : undefined}
                    className={`${dragClass(c.id, 'field')} ${down ? 'dim' : ''} ${c.state === 'ko' ? 'ko-row' : ''} ${sub ? 'swap-row' : ''}`}
                  >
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
          <div className="table-wrap squad-table break-bench">
            <table className="data">
              <thead>
                <tr>
                  <th />
                  <th>{t('col.name')}</th>
                  <th>{t('col.condition')}</th>
                  <th>{t('col.role')}</th>
                  <th>{t('col.line')}</th>
                  <th title={t('col.orders.title')}>{t('col.orders')}</th>
                  <th>{t('col.build')}</th>
                  <th className="num">{t('col.hp')}</th>
                  <th>{t('col.morale')}</th>
                  <th title={t('break.matchups.title')}>{t('break.matchups')}</th>
                  <th>{t('break.enterFor')}</th>
                </tr>
              </thead>
              <tbody className={`group grp-bench ${dropClass('bench')}`} data-drop-group="bench">
                <tr className="group-head">
                  <td colSpan={11}>
                    <span className="group-title">
                      <b>{t('break.benchTitle')}</b>
                      <span className="mono">{bench.length}</span>
                      <span className="faint">{t('break.dragHint')}</span>
                    </span>
                  </td>
                </tr>
                {bench.map((b) => {
                  const sub = subs.find((x) => x.inId === b.id);
                  return (
                    <BenchTableRow
                      key={b.id}
                      c={b}
                      foes={combat.active(1)}
                      cfg={cfg}
                      sub={sub ?? null}
                      outLine={sub ? combat.get(sub.outId).line : null}
                      options={mine.filter((m) => !outIds.has(m.id) || sub?.outId === m.id)}
                      canAdd={!!sub || subs.length < subsLeft}
                      stateTag={stateTag}
                      onPick={(outId) => bringOn(b.id, outId)}
                      onPatch={(p) => sub && patchSub(sub.outId, p)}
                      className={dragClass(b.id, 'bench')}
                      onPointerDown={(e) => start(e, b.id)}
                    />
                  );
                })}
              </tbody>
            </table>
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

/** Element match-ups one way: the mark, then the crests of the foes still standing. */
function MatchUp({ foes, className, title, mark }: { foes: Combatant[]; className: string; title: string; mark: string }) {
  if (foes.length === 0) return null;
  return (
    <span className={`bb-match ${className}`} title={title}>
      {mark}
      {foes.map((f) => (
        <Crest key={f.id} speciesId={f.speciesId} name={f.name} size={18} />
      ))}
    </span>
  );
}

/**
 * A substitute at a break, laid out as in Tactics (grip, name, fatigue, role, line, order, skills, health), then its
 * morale, its element match-ups and who it replaces. Role, line and order open once it comes on: nothing moves.
 */
function BenchTableRow({
  c,
  foes,
  cfg,
  sub,
  outLine,
  options,
  canAdd,
  stateTag,
  onPick,
  onPatch,
  className,
  onPointerDown,
}: {
  c: Combatant;
  foes: Combatant[];
  cfg: Combat['cfg'];
  sub: SubstitutionDecision | null;
  outLine: Line | null;
  options: Combatant[];
  canAdd: boolean;
  stateTag: (s: string) => string;
  onPick: (outId: string | null) => void;
  onPatch: (p: Partial<SubstitutionDecision>) => void;
  className: string;
  onPointerDown: (e: ReactPointerEvent<HTMLTableRowElement>) => void;
}) {
  const { t, lang } = useT();
  const strong = foes.filter((f) => c.elements.some((e) => elementMultiplier(e, f.elements, cfg) > 1));
  const weak = foes.filter((f) => f.elements.some((e) => elementMultiplier(e, c.elements, cfg) > 1));
  const fatigue = Math.round(c.preFatigue);
  const role = sub?.role ?? c.role;
  const natural = SPECIES[c.speciesId]?.roles ?? [];
  const level = levelOfAbility(c.ability, cfg);
  return (
    <tr data-row-id={c.id} onPointerDown={onPointerDown} className={`${className} ${sub ? 'sub-on' : ''}`}>
      <td>
        <span className="drag-grip" title={t('break.dragHint')} aria-hidden="true">
          ⠿
        </span>
      </td>
      <td>
        <span className="sq-who">
          <Crest speciesId={c.speciesId} name={c.name} level={level} />
          <span className="sq-who-text">
            <b>{c.name}</b>
            <small>
              <SpeciesIcon id={c.speciesId} /> <span className="bb-species">{speciesName(c.speciesId, lang)}</span> <ElementDots speciesId={c.speciesId} /> {t('break.level', { n: level })}
            </small>
          </span>
        </span>
      </td>
      <td>
        <span className="cond-cell" title={`${t('col.fatigue')} ${fatigue} %\n${t('col.stamina')} ${Math.round(staminaFraction(c) * 100)} %`}>
          <Bar value={Math.max(fatigue, FATIGUE_SLIVER)} max={100} color={fatigueColor(fatigue)} />
        </span>
      </td>
      <td>
        <span className="row" style={{ gap: 4 }}>
          <RoleIcon role={role} />
          <select
            className={`compact ${natural.includes(role) ? '' : 'off-role'}`}
            title={natural.includes(role) ? t('break.subRole.title') : t('break.offRole.title')}
            value={role}
            disabled={!sub}
            onChange={(e) => onPatch({ role: e.target.value as RoleId })}
          >
            {ROLE_IDS.map((r) => (
              <option key={r} value={r}>
                {roleText(r, lang).name}
                {natural.includes(r) ? '' : ` (${t('break.offRole')})`}
              </option>
            ))}
          </select>
        </span>
      </td>
      <td>
        <select
          className="compact"
          title={t('break.subLine.title')}
          value={sub ? (sub.line ?? outLine ?? 'front') : ''}
          disabled={!sub}
          onChange={(e) => onPatch({ line: e.target.value as Line })}
        >
          {!sub && <option value="">—</option>}
          <option value="front">{t('line.front')}</option>
          <option value="back">{t('line.back')}</option>
        </select>
      </td>
      <td>
        <StanceSelect title={t('break.subStance.title')} disabled={!sub} value={sub?.stance ?? c.stance} onChange={(stance) => onPatch({ stance })} />
      </td>
      <td>
        <span className="bb-skills">
          {c.abilities
            .filter((a) => ABILITIES[a])
            .map((a) => (
              <span key={a} className="build-chip" style={{ ['--c' as string]: abilityColor(a, c.elements) }} title={`${abilityText(a, lang).name}
${abilityText(a, lang).description}`}>
                <KindIcon kind={ABILITIES[a]!.kind} /> {abilityText(a, lang).name}
              </span>
            ))}
        </span>
      </td>
      <td className="num">{Math.round(c.hp) < c.maxHp ? `${Math.round(c.hp)}/${c.maxHp}` : c.maxHp}</td>
      <td style={{ color: moraleColor(c.morale) }}>{t(moraleKey(c.morale))}</td>
      <td>
        <span className="bb-matchups">
          <MatchUp foes={strong} className="good-text" mark="▲" title={t('break.strongVs', { names: strong.map((f) => f.name).join(', ') })} />
          <MatchUp foes={weak} className="bad-text" mark="▼" title={t('break.weakVs', { names: weak.map((f) => f.name).join(', ') })} />
        </span>
      </td>
      <td>
        <select className={`compact bb-for ${sub ? 'incoming' : ''}`} title={t('break.enterFor')} value={sub?.outId ?? ''} disabled={!canAdd} onChange={(e) => onPick(e.target.value || null)}>
          <option value="">{t('break.stayBench')}</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name} ({roleText(o.role, lang).name}, {Math.round(hpFraction(o) * 100)} %{o.state !== 'active' ? `, ${stateTag(o.state)}` : ''})
            </option>
          ))}
        </select>
      </td>
    </tr>
  );
}
