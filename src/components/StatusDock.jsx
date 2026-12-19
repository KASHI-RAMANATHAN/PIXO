import { Coffee, Heart, Moon, ShoppingBag, Sparkles, Sun } from 'lucide-react';
import { xpNeededForLevel } from '../lib/catalog';

export function StatusDock({
  pet,
  lampOff,
  onFeed,
  onPet,
  onToggleLamp,
  onTossBall,
  onOpenShop,
  onOpenShare,
}) {
  const nextXp = xpNeededForLevel(pet.level);
  const xpPct = Math.min(100, Math.round((pet.xp / nextXp) * 100));

  return (
    <aside className="card panel">
      <div className="panel-head">
        <div>
          <h2 className="panel-title">{pet.name}</h2>
          <p className="panel-sub">
            Level {pet.level} · {pet.streakDays}-day streak · {pet.focusSessionsCompleted || 0} sessions
          </p>
        </div>
        <button type="button" className="btn btn-sm" onClick={onOpenShop}>
          <ShoppingBag size={14} />
          Shop
        </button>
      </div>

      <div className="stats-row">
        <div className="stat-chip">
          <div className="stat-value">{pet.coins}</div>
          <div className="stat-label">Coins</div>
        </div>
        <div className="stat-chip">
          <div className="stat-value" style={{ color: 'var(--accent-gem)' }}>{pet.gems}</div>
          <div className="stat-label">Star Gems</div>
        </div>
        <div className="stat-chip">
          <div className="stat-value">{pet.streakDays}d</div>
          <div className="stat-label">Streak</div>
        </div>
      </div>

      <div className="meter-list">
        <div className="meter-row">
          <div className="meter-label-line">
            <span className="meter-name">Hunger</span>
            <span className="meter-pct">{Math.round(pet.hunger)}%</span>
          </div>
          <div className="meter-track">
            <div className="meter-fill fill-hunger" style={{ width: `${Math.round(pet.hunger)}%` }} />
          </div>
        </div>

        <div className="meter-row">
          <div className="meter-label-line">
            <span className="meter-name">Energy</span>
            <span className="meter-pct">{Math.round(pet.energy)}%</span>
          </div>
          <div className="meter-track">
            <div className="meter-fill fill-energy" style={{ width: `${Math.round(pet.energy)}%` }} />
          </div>
        </div>

        <div className="meter-row">
          <div className="meter-label-line">
            <span className="meter-name">Vibe</span>
            <span className="meter-pct">{Math.round(pet.vibe)}%</span>
          </div>
          <div className="meter-track">
            <div className="meter-fill fill-vibe" style={{ width: `${Math.round(pet.vibe)}%` }} />
          </div>
        </div>

        <div className="meter-row">
          <div className="meter-label-line">
            <span className="meter-name">XP to Lv.{pet.level + 1}</span>
            <span className="meter-pct">{pet.xp}/{nextXp}</span>
          </div>
          <div className="meter-track">
            <div className="meter-fill fill-xp" style={{ width: `${xpPct}%` }} />
          </div>
        </div>
      </div>

      <div className="care-actions">
        <button type="button" className="btn btn-sm" onClick={onFeed} disabled={lampOff}>
          <Coffee size={14} />
          Feed (8c)
        </button>
        <button type="button" className="btn btn-sm" onClick={onPet} disabled={lampOff}>
          <Heart size={14} />
          Pet / Boop
        </button>
        <button type="button" className="btn btn-sm" onClick={onTossBall} disabled={lampOff}>
          <Sparkles size={14} />
          Toss Ball
        </button>
        <button type="button" className="btn btn-sm" onClick={onToggleLamp}>
          {lampOff ? <Sun size={14} /> : <Moon size={14} />}
          {lampOff ? 'Wake Up' : 'Sleep Mode'}
        </button>
      </div>

      <hr className="divider" />

      <button type="button" className="btn btn-primary" onClick={onOpenShare}>
        Export Shareable Pet Card
      </button>
    </aside>
  );
}
