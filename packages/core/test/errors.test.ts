import { describe, expect, it } from 'vitest';
import { AdapterError, IllegalChoiceError, SimulatorError } from '../src/index.js';

describe('IllegalChoiceError', () => {
  it('carries the side, the rejected choice and the reason given for the rejection', () => {
    const error = new IllegalChoiceError('p2', 'switch 3', "Can't switch: You can't switch to a fainted Pokémon");
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(IllegalChoiceError);
    expect(error.name).toBe('IllegalChoiceError');
    expect(error.side).toBe('p2');
    expect(error.choice).toBe('switch 3');
    expect(error.reason).toBe("Can't switch: You can't switch to a fainted Pokémon");
    expect(error.message).toBe(`p2 illegal choice "switch 3": Can't switch: You can't switch to a fainted Pokémon`);
  });
});

describe('SimulatorError', () => {
  it('keeps the message and the original exception as its cause', () => {
    const original = new RangeError('boom');
    const error = new SimulatorError('battle could not be restored', { cause: original });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('SimulatorError');
    expect(error.message).toBe('battle could not be restored');
    expect(error.cause).toBe(original);
  });
});

describe('AdapterError', () => {
  it('carries a machine-readable reason beside the message', () => {
    const error = new AdapterError('unsupported-species', 'the calculator cannot build Gastrodon-East');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('AdapterError');
    expect(error.reason).toBe('unsupported-species');
    expect(error.message).toBe('the calculator cannot build Gastrodon-East');
  });

  it('carries the reason unlisted-species', () => {
    const error = new AdapterError('unlisted-species', 'the set table has no sets for Missingno');
    expect(error.reason).toBe('unlisted-species');
    expect(error.message).toBe('the set table has no sets for Missingno');
  });

  it('carries the reason position-exception', () => {
    const error = new AdapterError('position-exception', 'the request is not an ordinary move request');
    expect(error.reason).toBe('position-exception');
  });

  it('keeps the original exception as its cause', () => {
    const original = new Error('Cannot read properties of undefined');
    const error = new AdapterError('calculator-exception', original.message, { cause: original });
    expect(error.reason).toBe('calculator-exception');
    expect(error.message).toBe('Cannot read properties of undefined');
    expect(error.cause).toBe(original);
  });

  it('is not mistaken for the other typed errors', () => {
    const error: unknown = new AdapterError('unsupported-species', 'x');
    expect(error instanceof SimulatorError).toBe(false);
    expect(error instanceof IllegalChoiceError).toBe(false);
  });
});
