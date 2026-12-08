import type { RichContentDocument } from "./documentContent";

export type UserRole = "participant" | "local_rabbi" | "local_admin" | "global_admin";
export type FileType = "source_sheet" | "review_sheet" | "recording" | "video" | "pdf" | "other" | "link" | "custom_review_packet";
export type Visibility = "everyone" | "chaburah";
export type FileCoverage = "week" | "bechina_review" | "entire_zman";
export type ReviewPublicationStatus = "draft" | "published" | "archived";
export type DiscussionMessageStatus = "active" | "hidden" | "deleted";
export type NotificationType =
  | "review_questions"
  | "discussion_posts"
  | "ask_rav_questions"
  | "rabbi_answers"
  | "uploads"
  | "join_requests"
  | "system";

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  phone?: string;
  country: string;
  city: string;
  role: UserRole;
  roleRequest?: Exclude<UserRole, "global_admin">;
  roleRequestStatus?: "none" | "pending" | "approved" | "rejected";
  chaburahId?: string;
}

export interface Chaburah {
  defaultProgramId?: string;
  id: string;
  name: string;
  status: "pending" | "active" | "inactive";
  address: string;
  city: string;
  country: string;
  rabbiName: string;
  schedule: string;
  contactEmail?: string;
  memberCount: number;
  discussionEnabled: boolean;
  joinRequiresApproval: boolean;
  askRavEnabled: boolean;
  zoomLink?: string;
  description?: string;
}

export interface ChaburahMembership {
  id: string;
  userId: string;
  chaburahId: string;
  memberRole: "participant" | "rabbi" | "admin";
  status: "pending" | "active" | "suspended" | "left";
  joinedAt: string;
  fullName?: string;
  email?: string;
}

export interface ChaburahMemberDirectoryItem {
  id: string;
  userId: string;
  chaburahId: string;
  memberRole: "participant" | "rabbi" | "admin";
  joinedAt: string;
  fullName?: string;
}

export interface Announcement {
  id: string;
  chaburahId?: string;
  title: string;
  body: string;
  postedBy: string;
  postedAt: string;
  isGlobal: boolean;
  isPinned?: boolean;
}

export interface LearningFile {
  language?: "en" | "he";
  programId?: string;
  id: string;
  title: string;
  coverage: FileCoverage;
  week: number | null;
  topic: string;
  visibility: Visibility;
  chaburahId?: string;
  uploadedBy: string;
  uploadedByName?: string;
  fileType: FileType;
  url?: string;
  storagePath?: string;
  reviewPacketId?: string;
  description?: string;
}

export type ContentSourceType = "notes" | "qa" | "source" | "intro" | "pace";
export type ContentDifficulty = "core" | "advanced" | "practical";
export type ReviewPacketStatus = "draft" | "published" | "archived";

export interface ContentChunk {
  language?: "en" | "he";
  contentDocument?: RichContentDocument;
  programId?: string;
  id: string;
  chunkCode: string;
  sourceType: ContentSourceType;
  siman: string;
  workbookTitle: string;
  sectionKey: string;
  sectionTitle: string;
  chunkTitle: string;
  chunkSummary?: string;
  contentMarkdown: string;
  sortOrder: number;
  officialShiurNumber?: number;
  estimatedMinutes?: number;
  difficulty: ContentDifficulty;
  tags: string[];
  sourceFileName?: string;
  sourceStartPage?: number;
  sourceEndPage?: number;
  isSelectable: boolean;
}

export interface ContentChunkLink {
  id: string;
  parentChunkId: string;
  relatedChunkId: string;
  relationType: "related_qa" | "related_note" | "related_source";
}

export interface ReviewPacket {
  language?: "en" | "he";
  chunkHeadingOptions?: import("./packetHeadings").PacketHeadingOptions;
  programId?: string;
  id: string;
  chaburahId: string;
  title: string;
  week: number;
  siman: string;
  status: ReviewPacketStatus;
  createdBy: string;
  publishedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewPacketItem {
  id: string;
  packetId: string;
  chunkId: string;
  sortOrder: number;
  chunk?: ContentChunk;
}

export interface ReviewPacketCoverage {
  chaburahId: string;
  week: number;
  packetId: string;
  packetTitle: string;
  chunkId: string;
  chunkCode: string;
  sectionKey: string;
  sectionTitle: string;
  sourceType: ContentSourceType;
  publishedAt?: string;
}

export interface ReviewQuestion {
  programId?: string;
  id: string;
  chaburahId?: string;
  sourceQuestionId?: string;
  week: number;
  topic: string;
  prompt: string;
  kind: "multiple_choice" | "true_false";
  choices: string[];
  visibility: Visibility;
  publicationStatus: ReviewPublicationStatus;
  isLibraryQuestion: boolean;
  isModelQuestion: boolean;
  isAutomaticModel?: boolean;
  correctChoiceIndex?: number;
  explanation?: string;
  enabled: boolean;
}

export interface AskRavQuestion {
  id: string;
  chaburahId: string;
  askerId: string;
  askerName?: string;
  askerEmail?: string;
  question: string;
  status: "submitted" | "answered";
  submittedAt: string;
  answer?: string;
  answeredAt?: string;
}

export interface DiscussionMessage {
  id: string;
  chaburahId: string;
  authorId: string;
  authorName?: string;
  parentMessageId?: string;
  body: string;
  status: DiscussionMessageStatus;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  chaburahId?: string;
  type: NotificationType;
  title: string;
  body: string;
  actionRoute?: string;
  actionParams: Record<string, string>;
  readAt?: string;
  createdAt: string;
}

export interface ReviewSession {
  programId?: string;
  chaburahId?: string;
  id: string;
  week: number | "all";
  totalQuestions: number;
  correctAnswers: number;
  completedAt: string;
}
