import { z } from 'zod';

export { z };

export const NonEmptyString = z.string().min(1);
export const Iso8601 = z.string().datetime({ offset: true });
export const Url = z.string().url();
export const PositiveInt = z.number().int().positive();
export const NonNegativeInt = z.number().int().nonnegative();
