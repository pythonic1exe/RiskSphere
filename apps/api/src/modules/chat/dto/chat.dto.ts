import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ChatChannelType, ChatMemberRole, TaskPriority, TaskType } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';

export class CreateChannelDto {
  @ApiProperty({ enum: ['PUBLIC', 'PRIVATE'] }) @IsIn(['PUBLIC', 'PRIVATE']) type!: 'PUBLIC' | 'PRIVATE';
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(60) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) memberIds?: string[];
}
export class UpdateChannelDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(2) @MaxLength(60) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() archived?: boolean;
}
export class OpenDirectDto { @ApiProperty({ format: 'uuid' }) @IsUUID() membershipId!: string; }
export class ChannelMemberDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() membershipId!: string;
  @ApiPropertyOptional({ enum: ChatMemberRole }) @IsOptional() @IsEnum(ChatMemberRole) role?: ChatMemberRole;
}
export class SendMessageDto {
  @ApiProperty({ description: 'Client-generated UUID; retries with the same id never duplicate' }) @IsUUID() clientId!: string;
  @ApiProperty() @IsString() @MaxLength(4000) body!: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() parentId?: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) mentions?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(5) @IsUUID('all', { each: true }) attachmentIds?: string[];
}
export class EditMessageDto {
  @ApiProperty() @IsString() @MaxLength(4000) body!: string;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) mentions?: string[];
}
export class MessagesQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() before?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() after?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() parentId?: string;
  @ApiPropertyOptional({ minimum: 1, maximum: 100 }) @IsOptional() @IsInt() @Min(1) @Max(100) limit?: number;
}
export class MarkReadDto { @ApiProperty() @IsString() seq!: string; }

export class CreateTicketFromMessageDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() projectId!: string;
  @ApiProperty({ enum: TaskType }) @IsEnum(TaskType) type!: TaskType;
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(200) title!: string;
  @ApiPropertyOptional({ description: 'Excerpt/description the user chose to share; never filled in by the server' }) @IsOptional() @IsString() @MaxLength(4000) description?: string;
  @ApiProperty({ enum: TaskPriority }) @IsEnum(TaskPriority) priority!: TaskPriority;
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) @IsOptional() @IsUUID() assigneeMembershipId?: string | null;
  @ApiPropertyOptional({ description: 'Required when a non-empty description is shared from a private or direct conversation to a wider audience' }) @IsOptional() @IsBoolean() acknowledgeAudience?: boolean;
}
export { ChatChannelType };
