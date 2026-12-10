import fs from 'fs-extra';
import path from 'path';
import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { DynamicConfig, IDynamicConfigModel } from '@blog/server/models/dynamic.config.model';
import { isEmpty, isEqual } from 'lodash';
import siteInfo from '@blog/server/configs/site.default.config';
import logger from '@blog/server/utils/logger.util';
import { isDevMode, isVercel } from '@blog/server/configs/index.config';
import { staticAssetsPath, publicPath } from '@blog/server/utils/path.util';
import { ConfigDto } from './dynamic.config.zod.schema';

export const CONFIG_KEY = 'app-config';

const config = {
    ...siteInfo,
};

@Injectable()
export class DynamicConfigService implements OnModuleInit {
    _config: DynamicConfig = new DynamicConfig();
    isHasfavicon = true;
    constructor(@InjectModel(DynamicConfig.name) private readonly configModel: IDynamicConfigModel) {}

    async onModuleInit() {
        await this.configModel.init();
        const data = await this.configModel.findOneAndUpdate({ key: CONFIG_KEY }, { $setOnInsert: {
            ...config,
            ...(isVercel ? {
                siteTitle: 'bnb', siteMetaKeyWords: 'bnb', siteMetaDescription: 'bnb',
                siteIcp: '', icpGovCn: '', github: 'https://github.com/brightmann',
                projectGithub: 'https://github.com/brightmann/bnb',
                siteDomain: process.env.VERCEL_PROJECT_PRODUCTION_URL || 'localhost:3000',
                githubClientId: '', githubClientSecret: '', smtpAuthUser: '', smtpAuthpass: '',
            } : {}),
        } }, { upsert: true, new: true });
        this.setConfig(data.toObject());
    }

    get config(): DynamicConfig {
        return this._config;
    }

    setConfig(data: DynamicConfig) {
        this._config = data;
        return this._config;
    }

    setIsHasfavicon(bool: boolean) {
        this.isHasfavicon = bool;
    }

    async updateConfig(data: ConfigDto) {
        if (!isVercel && !isEmpty(data.siteLogo)) {
            const siteLogo = await this.handleSiteLogoUrl({ siteLogo: data.siteLogo ?? '' });
            Object.assign(data, {
                siteLogo,
            });
        }
        await this.configModel.updateOne({ key: CONFIG_KEY }, data, { runValidators: true });
        const res = await this.configModel.findOne({ key: CONFIG_KEY });
        this.setConfig(res?.toObject() || this._config);
        return this.config;
    }

    /**
     * 当处于开发环境，不使用域名
     * 当线上环境采用缺省协议入库，即用 // 替代 http(s)://
     */
    get siteDomain(): string {
        if (isDevMode) {
            return '';
        }
        return '//' + this.config.siteDomain;
    }

    async handleSiteLogoUrl(data: { siteLogo: string }) {
        // 重新映射路径
        const oldPath = path.normalize(data.siteLogo.replace(this.siteDomain, publicPath));
        const copyAimPath = path.normalize(staticAssetsPath + '/logo.svg');
        if (isEqual(oldPath, copyAimPath)) {
            // 新旧路径一样则直接返回
            return data.siteLogo;
        }
        await fs.copy(oldPath, copyAimPath);
        return this.siteDomain + '/static/logo.svg';
    }
}
