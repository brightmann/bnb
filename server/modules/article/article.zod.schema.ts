import mongoose from 'mongoose';
import { z } from 'zod';

export const createArticleZodSchema = z
    .object({
        _id: z.string(),
        isDraft: z.boolean(),
        title: z.string().trim().min(1).max(80),
        content: z.string().trim().min(1).max(250_000),
        screenshot: z.string().trim().max(100),
        category: z.string().refine(mongoose.Types.ObjectId.isValid),
        tags: z.array(z.string().trim()).max(3),
    })
    .partial({
        _id: true,
        isDraft: true,
        screenshot: true,
        tags: true,
    });

export type CreateArticleDto = z.infer<typeof createArticleZodSchema>;

export const updateArticleZodSchema = z
    .object({
        title: z.string().trim().min(1).max(80),
        content: z.string().trim().min(1).max(250_000),
        screenshot: z.string().trim().max(100),
        category: z.string().refine(mongoose.Types.ObjectId.isValid),
        tags: z.array(z.string().trim()).max(3),
        isDraft: z.boolean(),
    })
    .partial({
        tags: true,
        screenshot: true,
        isDraft: true,
    });

export type UpdateArticleDto = z.infer<typeof updateArticleZodSchema>;

export const requestArticlesZodSchema = z
    .object({
        tag: z.string().trim().min(1).max(20),
        title: z.string().trim().min(1).max(80),
        cid: z.string().refine(mongoose.Types.ObjectId.isValid),
        isDraft: z.boolean(),
        page: z.number({ coerce: true }).min(1).max(100).default(1),
        limit: z.number({ coerce: true }).min(1).max(100).default(5),
    })
    .partial();

export type RequestArticlesDto = z.infer<typeof requestArticlesZodSchema>;
