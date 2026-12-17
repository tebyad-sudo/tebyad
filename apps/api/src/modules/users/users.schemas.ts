import { z } from 'zod';

const name = z.string().trim().min(1).max(80);

export const updateProfileSchema = z
  .object({
    firstName: name,
    lastName: name,
    /** Free text until the owner provides the fixed list of levels. */
    academicLevel: z.string().trim().min(1).max(80),
    university: z.string().trim().max(120),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'حداقل یک فیلد لازم است');

export type UpdateProfileDto = z.infer<typeof updateProfileSchema>;
