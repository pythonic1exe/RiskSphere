import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TaskLinkType, TaskPriority, TaskSourceType, TaskStatus, TaskType } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, Min, MaxLength, MinLength } from 'class-validator';

export class CreateTaskDto {
  @ApiProperty() @IsString() @MinLength(2) title!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiProperty({ enum: TaskPriority }) @IsEnum(TaskPriority) priority!: TaskPriority;
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) @IsOptional() @IsUUID() assigneeMembershipId?: string | null;
  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true }) @IsOptional() @IsDateString() dueDate?: string | null;
}

export class CreateFindingTaskDto extends CreateTaskDto {}

export class UpdateTaskDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(2) title?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() description?: string | null;
  @ApiPropertyOptional({ enum: TaskPriority }) @IsOptional() @IsEnum(TaskPriority) priority?: TaskPriority;
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) @IsOptional() @IsUUID() assigneeMembershipId?: string | null;
  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true }) @IsOptional() @IsDateString() dueDate?: string | null;
  @ApiPropertyOptional({ enum: TaskType, description: 'Project tickets only' }) @IsOptional() @IsEnum(TaskType) type?: TaskType;
  @ApiPropertyOptional({ type: [String], description: 'Project tickets only' }) @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(30, { each: true }) labels?: string[];
  @ApiPropertyOptional({ description: 'Reject the edit if the ticket changed since this updatedAt' }) @IsOptional() @IsDateString() expectedUpdatedAt?: string;
}

export class CreateTicketDto {
  @ApiProperty() @IsString() @MinLength(2) @MaxLength(200) title!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10000) description?: string;
  @ApiPropertyOptional({ enum: TaskType }) @IsOptional() @IsEnum(TaskType) type?: TaskType;
  @ApiPropertyOptional({ enum: TaskPriority }) @IsOptional() @IsEnum(TaskPriority) priority?: TaskPriority;
  @ApiPropertyOptional({ format: 'uuid', nullable: true }) @IsOptional() @IsUUID() assigneeMembershipId?: string | null;
  @ApiPropertyOptional({ type: String, format: 'date-time', nullable: true }) @IsOptional() @IsDateString() dueDate?: string | null;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(30, { each: true }) labels?: string[];
}

export class TransitionTaskDto {
  @ApiProperty({ enum: TaskStatus }) @IsEnum(TaskStatus) status!: TaskStatus;
  @ApiPropertyOptional({ description: 'Required for BLOCKED, CANCELLED and reopening (TODO); completion notes for DONE' }) @IsOptional() @IsString() @MaxLength(2000) reason?: string;
  @ApiPropertyOptional({ enum: TaskStatus, description: 'Fail with 409 if the ticket is no longer in this status' }) @IsOptional() @IsEnum(TaskStatus) expectedStatus?: TaskStatus;
}

export class CommentDto { @ApiProperty() @IsString() @MinLength(1) @MaxLength(4000) body!: string; }
export class TaskLinkDto {
  @ApiProperty({ enum: TaskLinkType }) @IsEnum(TaskLinkType) type!: TaskLinkType;
  @ApiProperty({ format: 'uuid' }) @IsUUID() entityId!: string;
}
export class MoveToProjectDto { @ApiProperty({ format: 'uuid' }) @IsUUID() projectId!: string; }

export class BlockTaskDto {
  @ApiProperty() @IsString() @MinLength(1) reason!: string;
}

export class CompleteTaskDto {
  @ApiPropertyOptional() @IsOptional() @IsString() completionNotes?: string;
}

export class CancelTaskDto {
  @ApiProperty() @IsString() @MinLength(1) reason!: string;
}

export class ReopenTaskDto {
  @ApiProperty() @IsString() @MinLength(1) reason!: string;
}

export class TaskQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 }) @IsOptional() @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 }) @IsOptional() @IsInt() @Min(1) @Max(100) pageSize?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 100 }) @IsOptional() @IsInt() @Min(1) @Max(100) limit?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() search?: string;
  @ApiPropertyOptional({ enum: TaskStatus }) @IsOptional() @IsEnum(TaskStatus) status?: TaskStatus;
  @ApiPropertyOptional({ enum: TaskPriority }) @IsOptional() @IsEnum(TaskPriority) priority?: TaskPriority;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() assigneeMembershipId?: string;
  @ApiPropertyOptional({ enum: TaskSourceType }) @IsOptional() @IsEnum(TaskSourceType) sourceType?: TaskSourceType;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() findingId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() projectId?: string;
  @ApiPropertyOptional({ enum: TaskType }) @IsOptional() @IsEnum(TaskType) type?: TaskType;
  @ApiPropertyOptional() @IsOptional() @IsString() label?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() overdue?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() assignedToMe?: boolean;
  @ApiPropertyOptional({ type: String, format: 'date-time' }) @IsOptional() @IsDateString() dueBefore?: string;
  @ApiPropertyOptional({ type: String, format: 'date-time' }) @IsOptional() @IsDateString() dueAfter?: string;
  @ApiPropertyOptional({ enum: ['taskNumber', 'title', 'status', 'priority', 'dueDate', 'createdAt', 'updatedAt'] }) @IsOptional() @IsIn(['taskNumber', 'title', 'status', 'priority', 'dueDate', 'createdAt', 'updatedAt']) sortBy?: 'taskNumber' | 'title' | 'status' | 'priority' | 'dueDate' | 'createdAt' | 'updatedAt';
  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' }) @IsOptional() @IsIn(['asc', 'desc']) sortOrder?: 'asc' | 'desc';
}
