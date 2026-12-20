import { describe, expect, it } from 'vitest'
import { isPolicyMode, resolvePolicy } from './policy.js'
import type { FeaturePolicy } from './policy.js'

/**
 * Written before `policy.ts` existed.
 *
 * This is the function a works-council agreement ends up resting on, so the
 * cases below are the sentences such an agreement is written in: forced on,
 * forced off, the person decides. The one that matters most is the fourth —
 * a choice the person made under an earlier configuration must not survive an
 * administrator turning the feature off.
 */

const policy = (overrides: Partial<FeaturePolicy> = {}): FeaturePolicy => ({
  mode: 'user',
  userDefault: false,
  ...overrides,
})

describe('resolvePolicy', () => {
  describe('mode "on" — the administrator decided, and it is on', () => {
    it('is enabled', () => {
      expect(resolvePolicy(policy({ mode: 'on' }), undefined).enabled).toBe(true)
    })

    it('cannot be changed by the person using it', () => {
      expect(resolvePolicy(policy({ mode: 'on' }), undefined).changeable).toBe(false)
    })

    it('is still shown, so nobody is surprised by what is being sent', () => {
      expect(resolvePolicy(policy({ mode: 'on' }), undefined).shown).toBe(true)
    })

    it('ignores a choice the person made earlier', () => {
      expect(resolvePolicy(policy({ mode: 'on' }), false).enabled).toBe(true)
    })

    it('ignores userDefault as well', () => {
      expect(resolvePolicy(policy({ mode: 'on', userDefault: false }), null).enabled).toBe(true)
    })
  })

  describe('mode "off" — the administrator decided, and it is off', () => {
    it('is not enabled', () => {
      expect(resolvePolicy(policy({ mode: 'off' }), undefined).enabled).toBe(false)
    })

    it('does not appear in the interface at all', () => {
      expect(resolvePolicy(policy({ mode: 'off' }), undefined).shown).toBe(false)
    })

    it('cannot be changed', () => {
      expect(resolvePolicy(policy({ mode: 'off' }), undefined).changeable).toBe(false)
    })

    it('overrides a choice the person made while the mode was "user"', () => {
      // The one that matters. A stored `true` from last week must not keep
      // sending read receipts after the works council said no.
      expect(resolvePolicy(policy({ mode: 'off' }), true).enabled).toBe(false)
    })

    it('overrides a userDefault of true', () => {
      expect(resolvePolicy(policy({ mode: 'off', userDefault: true }), undefined).enabled)
        .toBe(false)
    })
  })

  describe('mode "user" — the person decides', () => {
    it('starts at userDefault when the person has not chosen', () => {
      expect(resolvePolicy(policy({ userDefault: true }), undefined).enabled).toBe(true)
      expect(resolvePolicy(policy({ userDefault: false }), undefined).enabled).toBe(false)
    })

    it('treats null the same as never having chosen', () => {
      // Storage hands back `null` for a key that is not there; `undefined`
      // comes from a caller that has not looked yet. Neither is a choice.
      expect(resolvePolicy(policy({ userDefault: true }), null).enabled).toBe(true)
    })

    it('follows the choice once there is one, in both directions', () => {
      expect(resolvePolicy(policy({ userDefault: true }), false).enabled).toBe(false)
      expect(resolvePolicy(policy({ userDefault: false }), true).enabled).toBe(true)
    })

    it('is shown and changeable', () => {
      const decision = resolvePolicy(policy(), undefined)
      expect(decision.shown).toBe(true)
      expect(decision.changeable).toBe(true)
    })
  })

  describe('a mode nobody recognises', () => {
    it('falls back to off, not to on', () => {
      // A typo in a hand-edited config.json must fail closed. The alternative
      // is a deployment that believes it switched read receipts off and is
      // sending them.
      const typo = { mode: 'disabled', userDefault: true } as unknown as FeaturePolicy
      const decision = resolvePolicy(typo, true)
      expect(decision.enabled).toBe(false)
      expect(decision.changeable).toBe(false)
      expect(decision.shown).toBe(false)
    })
  })

  it('never reports something as changeable while it is not shown', () => {
    // A control the person cannot see is not a control they can change. This
    // is the invariant the interface relies on when it decides what to draw.
    for (const mode of ['on', 'off', 'user', 'nonsense'] as const) {
      for (const choice of [undefined, null, true, false]) {
        const decision = resolvePolicy(
          { mode, userDefault: false } as unknown as FeaturePolicy,
          choice,
        )
        if (decision.changeable) expect(decision.shown).toBe(true)
      }
    }
  })
})

describe('isPolicyMode', () => {
  it('accepts the three modes', () => {
    expect(isPolicyMode('on')).toBe(true)
    expect(isPolicyMode('off')).toBe(true)
    expect(isPolicyMode('user')).toBe(true)
  })

  it('rejects anything else a hand-edited file might hold', () => {
    for (const value of ['ON', 'yes', '', true, false, 0, 1, null, undefined, {}, ['on']]) {
      expect(isPolicyMode(value)).toBe(false)
    }
  })
})
