import React from 'react';

/**
 * Renders tiny pixel desk props beside the pet (Coffee Mode cup + Shop props)
 * and the "ON AIR" call-watchdog badge when Zoom/Meet/Teams/Discord is active.
 * @param {{ propId: string, size?: number, animated?: boolean }} props
 */
export function PixelPropIcon({ propId, size = 24, animated = false }) {
  if (propId === 'coffee_mug') {
    return (
      <svg width={size} height={size} viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
        {/* Rising steam */}
        <rect x="4" y="1" width="1" height="2" fill="#F4F4F0" opacity={animated ? 0.9 : 0.65} />
        <rect x="7" y="1.5" width="1" height="1.5" fill="#B8FF3B" opacity="0.75" />
        {/* Mug body */}
        <rect x="2" y="4" width="7" height="6" fill="#2A2A32" />
        <rect x="3" y="4" width="5" height="1" fill="#6F4E37" />
        <rect x="3" y="5" width="5" height="4" fill="#F4F4F0" />
        <rect x="4" y="6" width="3" height="2" fill="#B8FF3B" opacity="0.45" />
        {/* Handle */}
        <rect x="9" y="5" width="2" height="1" fill="#F4F4F0" />
        <rect x="10" y="6" width="1" height="2" fill="#F4F4F0" />
        <rect x="9" y="8" width="2" height="1" fill="#F4F4F0" />
      </svg>
    );
  }

  if (propId === 'mini_cactus') {
    return (
      <svg width={size} height={size} viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
        {/* Pot */}
        <rect x="3" y="8" width="6" height="3" fill="#B87333" />
        <rect x="2.5" y="7.5" width="7" height="1" fill="#FFBE3D" opacity="0.65" />
        {/* Cactus */}
        <rect x="5" y="2" width="2" height="5.5" fill="#B8FF3B" />
        <rect x="3" y="4" width="2" height="1" fill="#7CC628" />
        <rect x="3" y="3" width="1" height="2" fill="#B8FF3B" />
        <rect x="7" y="4.5" width="2" height="1" fill="#7CC628" />
        <rect x="8" y="3.5" width="1" height="2" fill="#B8FF3B" />
      </svg>
    );
  }

  if (propId === 'pixel_headphones') {
    return (
      <svg width={size} height={size} viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
        {/* Band */}
        <rect x="3" y="2" width="6" height="1" fill="#F4F4F0" />
        <rect x="2" y="3" width="1" height="4" fill="#F4F4F0" />
        <rect x="9" y="3" width="1" height="4" fill="#F4F4F0" />
        {/* Ear cups */}
        <rect x="1" y="6" width="2.5" height="3.5" fill="#2A2A32" />
        <rect x="1.5" y="6.5" width="1.5" height="2.5" fill="#B8FF3B" />
        <rect x="8.5" y="6" width="2.5" height="3.5" fill="#2A2A32" />
        <rect x="9" y="6.5" width="1.5" height="2.5" fill="#B8FF3B" />
      </svg>
    );
  }

  // retro_lamp
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" shapeRendering="crispEdges" aria-hidden="true">
      {/* Warm glow */}
      <rect x="2" y="5" width="8" height="2" fill="#FFBE3D" opacity="0.22" />
      {/* Shade */}
      <rect x="3" y="2" width="6" height="3" fill="#FFBE3D" />
      <rect x="4" y="1" width="4" height="1" fill="#F4F4F0" />
      {/* Stand & base */}
      <rect x="5.5" y="5" width="1" height="4" fill="#7A7A85" />
      <rect x="3.5" y="9" width="5" height="1.5" fill="#F4F4F0" />
    </svg>
  );
}

/**
 * @param {{ keepAwake?: boolean, equippedPropIds?: string[], onAirApp?: string }} props
 */
export function DeskProps({
  keepAwake = false,
  equippedPropIds = [],
  onAirApp = '',
}) {
  const showCoffee = keepAwake || equippedPropIds.includes('coffee_mug');
  const otherProps = equippedPropIds.filter((id) => id !== 'coffee_mug');

  if (!showCoffee && otherProps.length === 0 && !onAirApp) {
    return null;
  }

  return (
    <div className="dp-desk-props" aria-hidden="true">
      {onAirApp && (
        <div className="dp-onair-badge" title={`Auto-muted for ${onAirApp}`}>
          <span className="dp-onair-dot" />
          <span>ON AIR</span>
        </div>
      )}

      {(showCoffee || otherProps.length > 0) && (
        <div className="dp-props-row">
          {showCoffee && (
            <div className={`dp-prop-item ${keepAwake ? 'dp-prop-item--awake' : ''}`} title={keepAwake ? 'Coffee Mode active (staying awake)' : 'Coffee Mug'}>
              <PixelPropIcon propId="coffee_mug" size={24} animated={keepAwake} />
            </div>
          )}
          {otherProps.map((propId) => (
            <div key={propId} className="dp-prop-item" title={propId.replace('_', ' ')}>
              <PixelPropIcon propId={propId} size={22} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
