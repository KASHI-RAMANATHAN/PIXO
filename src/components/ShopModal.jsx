import { useState } from 'react';
import { X } from 'lucide-react';
import { FUR_COLORS, GEM_PACKS, SHOP_ITEMS } from '../lib/catalog';
import { soundSynth } from '../engine/soundSynth';

const TABS = [
  { id: 'hats', label: 'Hats' },
  { id: 'glasses', label: 'Glasses' },
  { id: 'auras', label: 'Auras' },
  { id: 'fur', label: 'Fur Color' },
  { id: 'room', label: 'Plants' },
  { id: 'wallpapers', label: 'Wallpapers' },
  { id: 'gems', label: 'Star Gems' },
];

export function ShopModal({ pet, onClose, onPurchaseItem, onEquipItem, onPurchaseGems }) {
  const [tab, setTab] = useState('hats');
  const [pendingPack, setPendingPack] = useState(null);
  const [notice, setNotice] = useState('');

  function flash(msg) {
    setNotice(msg);
    window.setTimeout(() => setNotice((curr) => (curr === msg ? '' : curr)), 2400);
  }

  function handleBuyOrEquip(item) {
    const owned = pet.unlockedItems.includes(item.id);
    if (owned) {
      soundSynth.playClick();
      onEquipItem(item);
      flash(`Updated ${item.name}`);
      return;
    }
    const ok = onPurchaseItem(item);
    if (ok) {
      soundSynth.playCoin();
      flash(`Unlocked & equipped ${item.name}!`);
    } else {
      flash(`Not enough ${item.currency === 'gems' ? 'Star Gems' : 'Coins'} yet!`);
    }
  }

  function handleConfirmGemPack() {
    if (!pendingPack) return;
    soundSynth.playFocusComplete();
    onPurchaseGems(pendingPack);
    flash(`Added +${pendingPack.gems} Star Gems (demo checkout).`);
    setPendingPack(null);
  }

  const filteredItems = SHOP_ITEMS.filter((i) => i.category === tab);

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Cosmetic Shop">
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2 className="modal-title">Shop & Room Customizer</h2>
            <p className="muted-text mono">
              {pet.coins} Coins · {pet.gems} Star Gems
            </p>
          </div>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label="Close shop">
            <X size={16} />
          </button>
        </div>

        <div className="tab-bar">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`tab-btn ${tab === t.id ? 'is-active' : ''}`}
              onClick={() => {
                soundSynth.playClick();
                setTab(t.id);
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        {notice && (
          <p style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--accent)' }}>{notice}</p>
        )}

        {tab === 'fur' ? (
          <div className="shop-grid">
            {FUR_COLORS.map((f) => {
              const owned = f.cost === 0 || pet.unlockedItems.includes(f.id);
              const equipped = pet.furColor === f.id;
              return (
                <div key={f.id} className={`shop-item ${equipped ? 'is-equipped' : ''}`}>
                  <div>
                    <div className="shop-swatch" style={{ background: f.hex, marginBottom: '0.55rem' }} />
                    <div className="shop-item-name">{f.name}</div>
                  </div>
                  <div className="shop-item-foot">
                    <span className="price-tag">
                      {owned ? 'Owned' : `${f.cost} ${f.currency === 'gems' ? 'gems' : 'c'}`}
                    </span>
                    <button
                      type="button"
                      className={`btn btn-sm ${equipped ? 'btn-primary' : ''}`}
                      onClick={() =>
                        handleBuyOrEquip({
                          id: f.id,
                          name: f.name,
                          category: 'fur',
                          cost: f.cost,
                          currency: f.currency,
                        })
                      }
                    >
                      {equipped ? 'Equipped' : owned ? 'Apply' : 'Unlock'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : tab === 'gems' ? (
          <>
            <p className="muted-text">
              Star Gems unlock rare crowns, neon visors, orbiting auras, and pastel twilight rooms. Below is a simulated demo checkout — no real payment is charged.
            </p>
            <div className="gem-packs">
              {GEM_PACKS.map((pack) => (
                <div key={pack.id} className="gem-pack-card">
                  <span className="small-meta">{pack.label}</span>
                  <div className="gem-amount">{pack.gems} Gems</div>
                  <span className="muted-text">{pack.bonus}</span>
                  <button
                    type="button"
                    className="btn btn-gem"
                    onClick={() => {
                      soundSynth.playClick();
                      setPendingPack(pack);
                    }}
                  >
                    Preview Buy · {pack.price}
                  </button>
                </div>
              ))}
            </div>

            {pendingPack && (
              <div className="checkout-box">
                <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                  Simulated Checkout — {pendingPack.label}
                </div>
                <p className="muted-text">
                  Test micro-transaction for {pendingPack.gems} Star Gems ({pendingPack.price}). Zero real card charge in local demo mode.
                </p>
                <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
                  <button type="button" className="btn btn-sm" onClick={() => setPendingPack(null)}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn-sm btn-primary" onClick={handleConfirmGemPack}>
                    Confirm Demo Purchase
                  </button>
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="shop-grid">
            {filteredItems.map((item) => {
              const owned = pet.unlockedItems.includes(item.id);
              const equipped =
                (item.category === 'hats' && pet.equippedHat === item.id) ||
                (item.category === 'glasses' && pet.equippedGlasses === item.id) ||
                (item.category === 'auras' && pet.equippedAura === item.id) ||
                (item.category === 'room' && pet.equippedPlant === item.id) ||
                (item.category === 'wallpapers' && pet.equippedWallpaper === item.id);
              return (
                <div key={item.id} className={`shop-item ${equipped ? 'is-equipped' : ''}`}>
                  <div>
                    <div className="shop-item-name">{item.name}</div>
                    <div className="shop-item-desc">{item.desc}</div>
                  </div>
                  <div className="shop-item-foot">
                    <span className="price-tag">
                      {owned ? 'Owned' : `${item.cost} ${item.currency === 'gems' ? 'gems' : 'c'}`}
                    </span>
                    <button
                      type="button"
                      className={`btn btn-sm ${equipped ? 'btn-primary' : ''}`}
                      onClick={() => handleBuyOrEquip(item)}
                    >
                      {equipped ? (item.category === 'room' || item.category === 'wallpapers' ? 'Active' : 'Unequip') : owned ? 'Equip' : 'Unlock'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
