import { Types } from 'mongoose';
import { Model } from 'mongoose';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CategoryDocument, Category } from '../../models/category.model';
import { escapeRegExp, isEqual, omit } from 'lodash';
import { IArticelModel, Article } from '@blog/server/models/article.model';
import { InjectModel } from '@nestjs/mongoose';
import sanitizeHtml from 'sanitize-html';

const cleanContent = (content: string) => sanitizeHtml(content.replace(/(<img[^>]+src=["'])http:\/\//gi, '$1https://'), {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img', 'iframe', 'figure', 'figcaption'],
    allowedAttributes: { ...sanitizeHtml.defaults.allowedAttributes,
        iframe: ['src', 'title', 'width', 'height', 'allow', 'allowfullscreen', 'loading'],
        img: ['src', 'alt', 'width', 'height', 'loading'], code: ['class'],
    },
    allowedSchemesByTag: { iframe: ['https'], img: ['https'] },
    allowedIframeHostnames: ['www.youtube.com', 'www.youtube-nocookie.com', 'player.vimeo.com', 'videa.hu', 'www.videa.hu', 'player.youku.com'],
    allowProtocolRelative: false,
    transformTags: { iframe: sanitizeHtml.simpleTransform('iframe', { loading: 'lazy' }), img: sanitizeHtml.simpleTransform('img', { loading: 'lazy' }) },
});
import { CreateArticleDto, RequestArticlesDto, UpdateArticleDto } from './article.zod.schema';
import { Draft, IDraftModel } from '@blog/server/models/draft.model';

function truncateString(str: string, maxLength = 180) {
    let result = '';
    let charCount = 0;
    for (let i = 0; i < str.length; i++) {
        const char = str.charAt(i);
        // eslint-disable-next-line no-control-regex
        if (/[^\x00-\xff]/.test(char)) {
            // 检测是否是中文字符
            charCount += 2;
        } else {
            charCount += 1;
        }
        if (charCount <= maxLength) {
            result += char;
        } else {
            break;
        }
    }
    return result + '...';
}

@Injectable()
export class ArticleService {
    constructor(
        @InjectModel(Article.name) private readonly articleModel: IArticelModel,
        @InjectModel(Category.name) private readonly categoryModel: Model<CategoryDocument>,
        @InjectModel(Draft.name) private readonly draftModel: IDraftModel
    ) {}

    async create(createArticleDto: CreateArticleDto) {
        const article = await this.articleModel.create({ ...createArticleDto, _id: createArticleDto._id ? new Types.ObjectId(createArticleDto._id) : undefined, category: new Types.ObjectId(createArticleDto.category), content: cleanContent(createArticleDto.content) });
        await this.categoryModel.updateOne({ _id: article.category.toString() }, { $inc: { articleCount: 1 } });
        return article;
    }

    async update(_id: string, data: UpdateArticleDto) {
        const article = await this.articleModel.findOneAndUpdate({ _id }, { ...data, content: cleanContent(data.content) }, {
            runValidators: true,
        });
        if (!article) {
            if (await this.draftModel.exists({ _id })) {
                const created = await this.create({ _id, ...data });
                await this.draftModel.deleteOne({ _id });
                return created;
            }
            throw new BadRequestException('找不到该文章！');
        }
        if (article.category && !isEqual(article.category.toString(), data.category)) {
            const reduceArticleCountForOldCateory = this.categoryModel.updateOne(
                { _id: article.category.toString() },
                { $inc: { articleCount: -1 } }
            );
            const increaseArticleCountForNewCateory = this.categoryModel.updateOne(
                { _id: data.category },
                { $inc: { articleCount: 1 } }
            );
            await Promise.all([reduceArticleCountForOldCateory, increaseArticleCountForNewCateory]);
        }
        return article;
    }

    async getArticleList(options: RequestArticlesDto) {
        const { page = 1, limit = 5 } = options;
        const query = {
            isDeleted: false,
            ...(options.title ? { title: new RegExp(escapeRegExp(options.title)) } : {}),
            ...(options.cid ? { category: options.cid } : {}),
            ...(options.isDraft === false ? { isDraft: options.isDraft } : {}),
            ...(options.tag ? { tags: { $elemMatch: { $regex: new RegExp(escapeRegExp(options.tag), 'i') } } } : {}),
        };
        const { docs, totalDocs } = await this.articleModel.paginate(query, {
            page,
            limit,
            sort: { createdAt: -1 },
            populate: [{ path: 'category' }],
        });
        return {
            items: docs.map((item) => {
                const data = item.toJSON();
                const textContent = sanitizeHtml(data.content, {
                    allowedTags: [],
                    allowedAttributes: {},
                });
                return {
                    ...omit(data, 'content'),
                    summary: truncateString(textContent),
                };
            }),
            totalCount: totalDocs,
        };
    }

    async getArticle(id: string, admin = false) {
        const article = await this.articleModel
            .findOneAndUpdate({ _id: id, isDeleted: false, ...(admin ? {} : { isDraft: false }) }, {
                $inc: { viewsCount: 1 },
            })
            .populate('category');

        if (!article) {
            throw new NotFoundException('没有该文章');
        }

        const timestamp = new Date(new Date().setHours(0, 0, 0, 0)).valueOf();
        const res = article.dayReadings.find((item) => {
            if (item.timestamp === timestamp) {
                return true;
            }
            return false;
        });
        if (res) {
            res.count += 1;
        } else {
            if (article.dayReadings.length >= 14) {
                article.dayReadings.pop();
            }
            article.dayReadings.push({ timestamp, count: 1 });
        }
        await article.save();

        if (article) {
            const data: any = article.toObject();
            const [prev, next] = await Promise.all([
                this.articleModel.find({ _id: { $gt: id }, isDraft: false, isDeleted: false }, 'title', { sort: { _id: 1 } }),
                this.articleModel.find({ _id: { $lt: id }, isDraft: false, isDeleted: false }, 'title', { sort: { _id: -1 } }),
            ]);
            data.prev = prev.length > 0 ? prev[0] : null;
            data.next = next.length > 0 ? next[0] : null;
            return data;
        }

        return article;
    }

    async getRandomArticles(size = 3) {
        return await this.articleModel.aggregate([{ $match: { isDeleted: false, isDraft: false } }, { $sample: { size } }]);
    }

    async deleteArticle(id: string) {
        const article = await this.articleModel.findById(id);
        await this.articleModel.deleteOne({ _id: id });
        if (!article) {
            throw new NotFoundException();
        }
        await this.categoryModel.updateOne({ _id: article.category.toString() }, { $inc: { articleCount: -1 } });
        return null;
    }

    // 批量删除文章
    public async batchDelete(articleIds: string[]) {
        return this.articleModel.find({ _id: { $in: articleIds } }).then(async (articles) => {
            if (articles.length <= 0) {
                throw new NotFoundException('没有可删除的文章条目');
            }
            articles.map(async (article: Article) => {
                return await this.categoryModel.updateOne({ _id: article.category.toString() }, { $inc: { articleCount: -1 } });
            });
            return this.articleModel.deleteMany({ _id: { $in: articleIds } });
        });
    }
}
