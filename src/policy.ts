/**
 * Three-state policy switches, and what they resolve to.
 *
 * Trapez has settings that an operator may not leave to the individual.
 * Read receipts and presence tell an employer when somebody read a message
 * and when they were at their desk; under German works-council law
 * (§ 87 Abs. 1 Nr. 6 BetrVG) that is *Verhaltenskontrolle*, and a works
 * council can agree it away for everyone, insist on it for nobody, or leave
 * the choice to each person. So each such setting has three states rather
 * than two:
 *
 * | Mode | What it means |
 * |---|---|
 * | `on` | On for everyone. The person cannot switch it off, and is told so. |
 * | `off` | Off for everyone. The setting does not appear in the interface. |
 * | `user` | Each person decides; `userDefault` is where they start. |
 *
 * Deciding what that means in a given moment is a pure function of the
 * policy and the person's own stored choice, which is why it lives here
 * rather than in the client: the archivar has to answer the same question,
 * and a second implementation of a compliance rule is a second chance to get
 * it wrong.
 *
 * This library only decides. Honouring the decision — not sending `m.read`,
 * not publishing presence — is the consumer's job, and it is a promise a
 * client makes, not one a server enforces. See the client's
 * `doc/admin-configuration.md`, which says so in those words.
 */

/** The three states a policy switch can be in. */
export type PolicyMode = 'on' | 'off' | 'user'

/** One switch, as an administrator writes it in the runtime configuration. */
export interface FeaturePolicy {
  mode: PolicyMode
  /** Where a person starts when `mode` is `user` and they have not chosen. */
  userDefault: boolean
}

/** What a policy and a person's choice come to, together. */
export interface PolicyDecision {
  /** Is the feature on for this person, right now? */
  enabled: boolean
  /** May this person change it? */
  changeable: boolean
  /** Does the setting appear in the interface at all? */
  shown: boolean
}

/**
 * Is this a mode we recognise?
 *
 * `config.json` is hand-edited on a production machine, so `"mode": "disabled"`
 * is a thing that will happen. Callers use this to notice rather than to
 * guess.
 */
export function isPolicyMode(value: unknown): value is PolicyMode {
  return value === 'on' || value === 'off' || value === 'user'
}

/**
 * The policy plus what the person chose, as a yes or a no.
 *
 * `userChoice` is `undefined` or `null` when they have never chosen —
 * storage hands back `null` for a key that is not there, and a caller that
 * has not looked yet has `undefined`. Neither is a choice, so both fall back
 * to `userDefault`.
 *
 * An unrecognised mode resolves to off, unshown and unchangeable. Failing
 * closed is the only safe direction here: the opposite is a deployment that
 * believes it switched read receipts off and is quietly sending them.
 */
export function resolvePolicy(
  policy: FeaturePolicy,
  userChoice: boolean | null | undefined,
): PolicyDecision {
  if (!isPolicyMode(policy?.mode)) {
    return { enabled: false, changeable: false, shown: false }
  }

  if (policy.mode === 'off') {
    return { enabled: false, changeable: false, shown: false }
  }

  if (policy.mode === 'on') {
    // Shown, but locked. Somebody whose read receipts are being sent should
    // be able to see that they are — that is the point of the switch
    // existing at all.
    return { enabled: true, changeable: false, shown: true }
  }

  return {
    enabled: typeof userChoice === 'boolean' ? userChoice : policy.userDefault,
    changeable: true,
    shown: true,
  }
}
