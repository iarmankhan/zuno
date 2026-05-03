import { describe, expect, it } from 'vitest';
import { stripLeadingMentions } from './strip-mentions.js';

describe('stripLeadingMentions', () => {
  it('strips a single leading bot mention', () => {
    expect(stripLeadingMentions('<@U07ABC123> hey')).toBe('hey');
  });

  it('strips multiple consecutive leading mentions', () => {
    expect(stripLeadingMentions('<@U07ABC> <@U08DEF> hey both')).toBe('hey both');
  });

  it('handles a message that is only a mention', () => {
    expect(stripLeadingMentions('<@U07ABC123>')).toBe('');
  });

  it('preserves leading whitespace then strips the mention', () => {
    expect(stripLeadingMentions('  <@U07ABC>   what is up')).toBe('what is up');
  });

  it('leaves messages without a leading mention untouched (modulo trim)', () => {
    expect(stripLeadingMentions('   hey there')).toBe('hey there');
  });

  it('preserves in-body mentions as task context', () => {
    expect(stripLeadingMentions('<@U07ABC> remind me to ping <@U99XYZ> tomorrow')).toBe(
      'remind me to ping <@U99XYZ> tomorrow',
    );
  });

  it('does not strip user names that look like mentions but lack <@>', () => {
    expect(stripLeadingMentions('@Zuno hey')).toBe('@Zuno hey');
  });
});
