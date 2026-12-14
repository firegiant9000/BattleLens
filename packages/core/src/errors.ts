import type { SideId } from './types.js';

/** The simulator refused a choice. `reason` is the simulator's own explanation. */
export class IllegalChoiceError extends Error {
  override readonly name = 'IllegalChoiceError';
  readonly side: SideId;
  readonly choice: string;
  readonly reason: string;

  constructor(side: SideId, choice: string, reason: string, options?: ErrorOptions) {
    super(`${side} illegal choice "${choice}": ${reason}`, options);
    this.side = side;
    this.choice = choice;
    this.reason = reason;
  }
}

/** The simulator failed, or was asked for something it cannot do. */
export class SimulatorError extends Error {
  override readonly name = 'SimulatorError';
}

/**
 * Why an adapter could not answer. `unsupported-species`: the calculator cannot build that Pokémon.
 * `calculator-exception`: the calculator threw for any other reason. `protocol-exception`: the tracker
 * could not apply a protocol line, or the protocol client holds something the tracker has no name for.
 * `unlisted-species`: the set table holds no sets for a species the view shows.
 * `position-exception`: a position could not be described from a view, or the simulator could not rebuild it.
 */
export type AdapterErrorReason =
  | 'unsupported-species'
  | 'calculator-exception'
  | 'protocol-exception'
  | 'unlisted-species'
  | 'position-exception';

/** An adapter could not answer. It is thrown; an adapter never returns a substitute value. */
export class AdapterError extends Error {
  override readonly name = 'AdapterError';
  readonly reason: AdapterErrorReason;

  constructor(reason: AdapterErrorReason, message: string, options?: ErrorOptions) {
    super(message, options);
    this.reason = reason;
  }
}
