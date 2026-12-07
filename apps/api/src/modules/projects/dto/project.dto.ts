import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ProjectRole, ProjectVisibility } from '@prisma/client';
import { IsBoolean, IsEnum, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

export class CreateProjectDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(120) name!: string;
  @ApiProperty({ description: '2-6 uppercase letters/digits, starts with a letter' }) @IsString() @Matches(/^[A-Z][A-Z0-9]{1,5}$/) key!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @ApiPropertyOptional({ enum: ProjectVisibility }) @IsOptional() @IsEnum(ProjectVisibility) visibility?: ProjectVisibility;
}
export class UpdateProjectDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(2) @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string | null;
  @ApiPropertyOptional({ enum: ProjectVisibility }) @IsOptional() @IsEnum(ProjectVisibility) visibility?: ProjectVisibility;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() archived?: boolean;
}
export class ProjectMemberDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() membershipId!: string;
  @ApiProperty({ enum: ProjectRole }) @IsEnum(ProjectRole) role!: ProjectRole;
}
export class UpdateProjectMemberDto {
  @ApiProperty({ enum: ProjectRole }) @IsEnum(ProjectRole) role!: ProjectRole;
}
export class ProjectChatDto {
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) @IsOptional() @IsUUID() channelId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() channelActivity?: boolean;
}
