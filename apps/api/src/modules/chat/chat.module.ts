import { Module } from '@nestjs/common';

import { AuthorizationModule } from '../../common/authorization/authorization.module';
import { PrismaModule } from '../../database/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { ChatActivityService } from './chat-activity.service';
import { ChatAttachmentsService } from './chat-attachments.service';
import { ChatEventsService } from './chat-events.service';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';

@Module({
  imports: [PrismaModule, AuthModule, AuthorizationModule],
  controllers: [ChatController],
  providers: [ChatService, ChatEventsService, ChatActivityService, ChatAttachmentsService],
  exports: [ChatService, ChatEventsService, ChatActivityService],
})
export class ChatModule {}
