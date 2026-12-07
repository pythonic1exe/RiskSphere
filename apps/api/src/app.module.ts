import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import appConfig from './config/app.config';
import { PrismaModule } from './database/prisma.module';
import { HealthModule } from './modules/health/health.module';
import { AuthModule } from './modules/auth/auth.module';
import { EmailModule } from './modules/email';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { InvitationsModule } from './modules/invitations/invitations.module';
import { FrameworksModule } from './modules/frameworks/frameworks.module';
import { RisksModule } from './modules/risks/risks.module';
import { ControlsModule } from './modules/controls/controls.module';
import { ComplianceModule } from './modules/compliance/compliance.module';
import { EvidenceModule } from './modules/evidence/evidence.module';
import { AuditsModule } from './modules/audits/audits.module';
import { FindingsModule } from './modules/findings/findings.module';
import { TasksModule } from './modules/tasks/tasks.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { ChatModule } from './modules/chat/chat.module';
import { SettingsModule } from './modules/settings/settings.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig],
    }),
    PrismaModule,
    HealthModule,
    AuthModule,
    EmailModule,
    OrganizationsModule,
    InvitationsModule,
    FrameworksModule,
    RisksModule,
    ControlsModule,
    ComplianceModule,
    EvidenceModule,
    AuditsModule,
    FindingsModule,
    TasksModule,
    ProjectsModule,
    ChatModule,
    SettingsModule,
    DashboardModule,
  ],
})
export class AppModule {}
