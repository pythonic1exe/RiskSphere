import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { AuthorizationModule } from '../../common/authorization/authorization.module';
import { PrismaModule } from '../../database/prisma.module';
import { FindingTasksController } from './finding-tasks.controller';
import { TaskActivityService } from './task-activity.service';
import { ChatModule } from '../chat/chat.module';
import { ProjectsModule } from '../projects/projects.module';
import { TasksController } from './tasks.controller';
import { TicketsController } from './tickets.controller';
import { TicketsService } from './tickets.service';
import { TasksService } from './tasks.service';

@Module({
  imports: [PrismaModule, AuthModule, AuthorizationModule, ChatModule, ProjectsModule],
  controllers: [TasksController, FindingTasksController, TicketsController],
  providers: [TasksService, TaskActivityService, TicketsService],
  exports: [TasksService],
})
export class TasksModule {}
