import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { LoginLogModule } from './modules/loginlog/loginlog.module';
import { ArticleModule } from './modules/article/article.module';
import { CategoryModule } from './modules/category/category.module';
import { CommentModule } from './modules/comment/comment.module';
import { FileModule } from './modules/file/file.module';
import { RssModule } from './modules/rss/rss.module';
import { SearchModule } from './modules/search/search.module';
import { UserModule } from './modules/user/user.module';
import { isProdMode, isVercel, MONGODB } from './configs/index.config';
import { TasksModule } from './modules/tasks/tasks.module';

import { MongooseModule } from '@nestjs/mongoose';
import { DynamicConfigModule } from './modules/dynamic-config/dynamic.config.module';
import { DraftModule } from './modules/draft/draft.module';

@Module({
    imports: [
        MongooseModule.forRoot(MONGODB.uri, isVercel ? { maxPoolSize: 5, serverSelectionTimeoutMS: 5000, retryAttempts: 1 } : {}),
        DynamicConfigModule,
        LoginLogModule,
        ArticleModule,
        CategoryModule,
        CommentModule,
        FileModule,
        RssModule,
        SearchModule,
        UserModule,
        DraftModule,
        ...(isProdMode && !isVercel ? [ScheduleModule.forRoot(), TasksModule] : []),
    ],
})
export class AppModule {}
