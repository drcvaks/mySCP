import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { formatSupabaseError } from "../lib/errors";
import { supabase } from "../lib/supabase";
import {
  Announcement,
  ChaburahMembership,
  ChaburahMemberDirectoryItem,
  AskRavQuestion,
  Chaburah,
  DiscussionMessage,
  LearningFile,
  NotificationItem,
  ReviewQuestion,
  ReviewSession
} from "../shared/types";
import { fallbackCurrentReviewWeek } from "../shared/reviewWeeks";
import { belongsToProgram, LearningProgram, legacySummerProgram, rolloutProgramSelection, selectablePrograms, SUMMER_PROGRAM } from "../shared/learningPrograms";
import { useAuthState } from "./AuthState";

interface ReviewFeedback {
  isCorrect: boolean;
  explanation: string;
}

interface ReviewAnswer {
  questionId: string;
  choiceIndex: number;
}

interface AppStateValue {
  programs: LearningProgram[];
  selectedProgramId: string;
  selectedProgram: LearningProgram;
  programsReady: boolean;
  hasUnsavedProgramEdits: boolean;
  registerProgramEdits: (editor: string, pending: boolean) => void;
  selectProgram: (programId: string) => void;
  makeProgramDefault: () => Promise<string | null>;
  hydrated: boolean;
  loading: boolean;
  error: string | null;
  selectedChaburahId?: string;
  chaburos: Chaburah[];
  memberships: ChaburahMembership[];
  chaburahMemberDirectory: ChaburahMemberDirectoryItem[];
  announcements: Announcement[];
  learningFiles: LearningFile[];
  reviewQuestions: ReviewQuestion[];
  reviewSessions: ReviewSession[];
  askRavQuestions: AskRavQuestion[];
  discussionMessages: DiscussionMessage[];
  discussionUnreadCount: number;
  notifications: NotificationItem[];
  notificationUnreadCount: number;
  currentReviewWeek: number;
  autoModelQuestions: boolean | null;
  setAutoModelQuestions: (enabled: boolean) => Promise<string | null>;
  refresh: () => Promise<void>;
  updateCurrentReviewWeek: (week: number) => Promise<string | null>;
  joinChaburah: (chaburahId: string) => Promise<string | null>;
  reviewMembershipRequest: (membershipId: string, approve: boolean) => Promise<string | null>;
  updateMembershipStatus: (
    membershipId: string,
    status: ChaburahMembership["status"]
  ) => Promise<string | null>;
  checkReviewAnswer: (questionId: string, choiceIndex: number) => Promise<ReviewFeedback>;
  saveReviewSession: (week: number | "all", answers: ReviewAnswer[]) => Promise<string | null>;
  submitAskRavQuestion: (question: string) => Promise<string | null>;
  submitDiscussionMessage: (body: string) => Promise<string | null>;
  editDiscussionMessage: (messageId: string, body: string) => Promise<string | null>;
  deleteDiscussionMessage: (messageId: string) => Promise<string | null>;
  hideDiscussionMessage: (messageId: string) => Promise<string | null>;
  markDiscussionRead: () => Promise<string | null>;
  markNotificationRead: (notificationId: string) => Promise<string | null>;
  markAllNotificationsRead: () => Promise<string | null>;
}

const AppStateContext = createContext<AppStateValue | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const { session, profile, refreshProfile } = useAuthState();
  const [chaburos, setChaburos] = useState<Chaburah[]>([]);
  const [memberships, setMemberships] = useState<ChaburahMembership[]>([]);
  const [chaburahMemberDirectory, setChaburahMemberDirectory] = useState<ChaburahMemberDirectoryItem[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [learningFiles, setLearningFiles] = useState<LearningFile[]>([]);
  const [reviewQuestions, setReviewQuestions] = useState<ReviewQuestion[]>([]);
  const [reviewSessions, setReviewSessions] = useState<ReviewSession[]>([]);
  const [askRavQuestions, setAskRavQuestions] = useState<AskRavQuestion[]>([]);
  const [discussionMessages, setDiscussionMessages] = useState<DiscussionMessage[]>([]);
  const [discussionUnreadCount, setDiscussionUnreadCount] = useState(0);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [notificationUnreadCount, setNotificationUnreadCount] = useState(0);
  const [currentReviewWeek, setCurrentReviewWeek] = useState(fallbackCurrentReviewWeek);
  const [loading, setLoading] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [hydratedUserId, setHydratedUserId] = useState<string | null>(null);
  const refreshSequence = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [programs, setPrograms] = useState<LearningProgram[]>([legacySummerProgram]);
  const [programsReady, setProgramsReady] = useState(false);
  const [programEditGuards, setProgramEditGuards] = useState<Record<string, boolean>>({});
  const registerProgramEdits = useCallback((editor: string, pending: boolean) => {
    setProgramEditGuards((values) => values[editor] === pending ? values : { ...values, [editor]: pending });
  }, []);
  const [programWeeks, setProgramWeeks] = useState<{ chaburah_id: string; program_id: string; current_week: number; auto_model_questions?: boolean }[]>([]);
  const [programSelection, setProgramSelection] = useState<{ userId?: string; chaburahId?: string; id: string } | null>(null);
  const currentChaburah = chaburos.find((c) => c.id === profile?.chaburahId);
  const requestedProgramId = programSelection && programSelection.userId === session?.user.id && programSelection.chaburahId === profile?.chaburahId
    ? programSelection.id : currentChaburah?.defaultProgramId ?? SUMMER_PROGRAM;
  const programAccess = { chaburahId: profile?.chaburahId, isGlobalAdmin: profile?.role === "global_admin" };
  const selectedProgramId = rolloutProgramSelection(requestedProgramId, programs, programsReady, programAccess);
  const selectedProgram = programs.find((p) => p.id === selectedProgramId) ?? legacySummerProgram;
  const activeReviewWeek = programWeeks.find((p) => p.chaburah_id === profile?.chaburahId && p.program_id === selectedProgramId)?.current_week
    ?? (selectedProgramId === SUMMER_PROGRAM ? currentReviewWeek : selectedProgram.defaultWeek);

  const refresh = useCallback(async () => {
    const sequence = ++refreshSequence.current;
    if (!session) {
      setHydratedUserId(null);
      setLoading(false);
      setError(null);
      setChaburos([]);
      setMemberships([]);
      setChaburahMemberDirectory([]);
      setAnnouncements([]);
      setLearningFiles([]);
      setReviewQuestions([]);
      setReviewSessions([]);
      setAskRavQuestions([]);
      setDiscussionMessages([]);
      setDiscussionUnreadCount(0);
      setNotifications([]);
      setNotificationUnreadCount(0);
      setCurrentReviewWeek(fallbackCurrentReviewWeek);
      setPrograms([legacySummerProgram]);
      setProgramWeeks([]);
      setProgramsReady(false);
      setProgramSelection(null);
      setProgramEditGuards({});
      setHydrated(true);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const [
        chaburosResult,
        membershipsResult,
        profilesResult,
        announcementsResult,
        filesResult,
        questionsResult,
        sessionsResult,
        askRavResult,
        discussionResult,
        discussionUnreadResult,
        notificationsResult,
        appSettingsResult,
        memberDirectoryResult,
        programsResult,
        programWeeksResult,
        programAccessResult
      ] = await Promise.all([
        supabase.from("chaburos").select("*").order("name"),
        supabase.from("chaburah_members").select("*").order("updated_at", { ascending: false }),
        supabase.from("profiles").select("id,email,full_name"),
        supabase.from("announcements").select("*").order("created_at", { ascending: false }),
        supabase.from("learning_files").select("*").order("created_at", { ascending: false }),
        supabase.from("review_questions").select("*").order("week").order("created_at"),
        supabase.from("review_sessions").select("*").eq("user_id", session.user.id).order("completed_at", { ascending: false }),
        supabase.from("ask_rav_questions").select("*").order("submitted_at", { ascending: false }),
        supabase.from("discussion_messages").select("*").order("created_at", { ascending: false }).limit(100),
        profile?.chaburahId
          ? supabase.rpc("count_unread_discussion_messages", {
              target_chaburah_id: profile.chaburahId
            })
          : Promise.resolve({ data: 0, error: null }),
        supabase.from("notifications").select("*").order("created_at", { ascending: false }).limit(50),
        supabase.from("app_settings").select("current_review_week").eq("id", true).maybeSingle(),
        profile?.chaburahId
          ? supabase.rpc("list_chaburah_member_directory", {
              target_chaburah_id: profile.chaburahId
            })
          : Promise.resolve({ data: [], error: null }),
        supabase.from("learning_programs").select("*").order("id"),
        supabase.from("chaburah_programs").select("*"),
        supabase.from("learning_program_chaburos").select("program_id,chaburah_id")
      ]);

      if (sequence !== refreshSequence.current) return;

      const firstError = [
        chaburosResult.error,
        membershipsResult.error,
        profilesResult.error,
        announcementsResult.error,
        filesResult.error,
        questionsResult.error,
        sessionsResult.error,
        askRavResult.error,
        discussionResult.error,
        discussionUnreadResult.error,
        notificationsResult.error,
        appSettingsResult.error?.code === "42P01" ? null : appSettingsResult.error,
        memberDirectoryResult.error
      ].find(Boolean);

      if (firstError) {
        setError(formatSupabaseError(firstError));
        return;
      }
      const missingPrograms = [programsResult.error, programWeeksResult.error].some((e) => e && ["42P01", "PGRST205"].includes(e.code));
      const programError = programsResult.error ?? programWeeksResult.error;
      if (programError && !missingPrograms) {
        setError(formatSupabaseError(programError));
        return;
      }
      if (programAccessResult.error && !["42P01", "PGRST205"].includes(programAccessResult.error.code)) {
        setError(formatSupabaseError(programAccessResult.error));
        return;
      }
      setProgramsReady(!programError);
      setPrograms(programsResult.data?.map((p) => ({
        id: p.id, name: p.name, topic: p.topic, defaultWeek: p.default_week, archived: p.archived,
        earlyAccess: p.early_access ?? false,
        allowedChaburahIds: (programAccessResult.data ?? []).filter((grant) => grant.program_id === p.id).map((grant) => grant.chaburah_id)
      })) ?? [legacySummerProgram]);
      setProgramWeeks(programWeeksResult.data ?? []);

      setChaburos(
        (chaburosResult.data ?? []).map((row) => ({
          id: row.id,
          name: row.name,
          defaultProgramId: row.default_program_id ?? SUMMER_PROGRAM,
          status: row.status,
          address: row.address ?? "",
          city: row.city,
          country: row.country,
          rabbiName: row.rabbi_name ?? "Rabbi not assigned",
          schedule: row.schedule_text ?? "Schedule not set",
          contactEmail: row.contact_email ?? undefined,
          memberCount: row.member_count,
          discussionEnabled: row.discussion_enabled,
          joinRequiresApproval: row.join_requires_approval,
          askRavEnabled: row.ask_rav_enabled ?? true,
          zoomLink: row.zoom_url ?? undefined,
          description: row.description ?? undefined
        }))
      );

      const profileById = new Map(
        (profilesResult.data ?? []).map((profileRow) => [
          profileRow.id,
          { email: profileRow.email, fullName: profileRow.full_name }
        ])
      );

      setMemberships(
        (membershipsResult.data ?? []).map((row) => {
          const memberProfile = profileById.get(row.user_id);
          return {
            id: row.id,
            userId: row.user_id,
            chaburahId: row.chaburah_id,
            memberRole: row.member_role,
            status: row.status,
            joinedAt: row.joined_at,
            fullName: memberProfile?.fullName,
            email: memberProfile?.email
          };
        })
      );

      const memberDirectory = (memberDirectoryResult.data ?? []).map((row) => ({
          id: row.id,
          userId: row.user_id,
          chaburahId: row.chaburah_id,
          memberRole: row.member_role,
          joinedAt: row.joined_at,
          fullName: row.full_name ?? undefined
        }));

      setChaburahMemberDirectory(memberDirectory);

      const displayNameById = new Map<string, string>();
      profileById.forEach((value, key) => {
        if (value.fullName || value.email) displayNameById.set(key, value.fullName ?? value.email);
      });
      memberDirectory.forEach((member) => {
        if (member.fullName) displayNameById.set(member.userId, member.fullName);
      });

      setDiscussionMessages(
        (discussionResult.data ?? [])
          .map((row) => ({
            id: row.id,
            chaburahId: row.chaburah_id,
            authorId: row.author_id,
            authorName: displayNameById.get(row.author_id),
            parentMessageId: row.parent_message_id ?? undefined,
            body: row.body,
            status: row.status,
            createdAt: row.created_at,
            updatedAt: row.updated_at
          }))
          .reverse()
      );
      setDiscussionUnreadCount(discussionUnreadResult.data ?? 0);
      const mappedNotifications = (notificationsResult.data ?? []).map((row) => ({
        id: row.id,
        userId: row.user_id,
        chaburahId: row.chaburah_id ?? undefined,
        type: row.type,
        title: row.title,
        body: row.body,
        actionRoute: row.action_route ?? undefined,
        actionParams: parseActionParams(row.action_params),
        readAt: row.read_at ?? undefined,
        createdAt: row.created_at
      }));
      setNotifications(mappedNotifications);
      setNotificationUnreadCount(mappedNotifications.filter((notification) => !notification.readAt).length);
      setCurrentReviewWeek(appSettingsResult.data?.current_review_week ?? fallbackCurrentReviewWeek);

      setAnnouncements(
        (announcementsResult.data ?? []).map((row) => ({
          id: row.id,
          chaburahId: row.chaburah_id ?? undefined,
          title: row.title,
          body: row.body,
          postedBy: row.posted_by,
          postedAt: row.created_at,
          isGlobal: row.visibility === "everyone",
          isPinned: row.is_pinned
        }))
      );

      setLearningFiles(
        (filesResult.data ?? []).map((row) => {
          const uploaderProfile = profileById.get(row.uploaded_by);
          return {
            id: row.id,
            chaburahId: row.chaburah_id ?? undefined,
            title: row.title,
            programId: row.program_id ?? SUMMER_PROGRAM,
            coverage: row.coverage ?? (row.week === null ? "entire_zman" : "week"),
            week: row.week,
            topic: row.topic,
            visibility: row.visibility,
            uploadedBy: row.uploaded_by,
            uploadedByName: uploaderProfile?.fullName ?? uploaderProfile?.email,
            fileType: row.file_type,
            language: row.language ?? "en",
            url: row.external_url ?? undefined,
            storagePath: row.storage_path ?? undefined,
            reviewPacketId: row.review_packet_id ?? undefined,
            description: row.description ?? undefined
          };
        })
      );

      setReviewQuestions(
        (questionsResult.data ?? []).map((row) => ({
          id: row.id,
          chaburahId: row.chaburah_id ?? undefined,
          sourceQuestionId: row.source_question_id ?? undefined,
          programId: row.program_id ?? SUMMER_PROGRAM,
          week: row.week,
          topic: row.topic,
          prompt: row.prompt,
          kind: row.kind,
          choices: Array.isArray(row.choices)
            ? row.choices.filter((choice): choice is string => typeof choice === "string")
            : [],
          visibility: row.visibility,
          publicationStatus: row.publication_status ?? "published",
          isLibraryQuestion: row.is_library_question ?? false,
          isModelQuestion: row.is_model_question ?? false,
          isAutomaticModel: row.is_automatic_model ?? false,
          enabled: row.enabled
        }))
      );

      setReviewSessions(
        (sessionsResult.data ?? []).map((row) => ({
          id: row.id,
          week: row.week ?? "all",
          programId: row.program_id ?? SUMMER_PROGRAM,
          chaburahId: row.chaburah_id ?? undefined,
          totalQuestions: row.total_questions,
          correctAnswers: row.correct_answers,
          completedAt: row.completed_at
        }))
      );

      setAskRavQuestions(
        (askRavResult.data ?? []).map((row) => {
          const askerProfile = profileById.get(row.asker_id);
          return {
            id: row.id,
            chaburahId: row.chaburah_id,
            askerId: row.asker_id,
            askerName: askerProfile?.fullName,
            askerEmail: askerProfile?.email,
            question: row.question,
            status: row.status === "answered" ? "answered" : "submitted",
            submittedAt: row.submitted_at,
            answer: row.answer ?? undefined,
            answeredAt: row.answered_at ?? undefined
          };
        })
      );
    } catch (refreshError) {
      if (sequence === refreshSequence.current) setError(formatSupabaseError(refreshError));
    } finally {
      if (sequence === refreshSequence.current) {
        setLoading(false);
        setHydratedUserId(session.user.id);
        setHydrated(true);
      }
    }
  }, [profile?.chaburahId, profile?.role, session]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const value = useMemo<AppStateValue>(
    () => ({
      hydrated: hydrated && (!session || hydratedUserId === session.user.id),
      loading,
      error,
      selectedChaburahId: profile?.chaburahId,
      chaburos,
      memberships,
      chaburahMemberDirectory,
      announcements,
      learningFiles: learningFiles.filter((file) => belongsToProgram(file, selectedProgramId)),
      reviewQuestions: reviewQuestions.filter((question) => belongsToProgram(question, selectedProgramId)),
      reviewSessions: reviewSessions.filter((record) => belongsToProgram(record, selectedProgramId) &&
        (!record.chaburahId || record.chaburahId === profile?.chaburahId)),
      askRavQuestions,
      discussionMessages,
      discussionUnreadCount,
      notifications,
      notificationUnreadCount,
      currentReviewWeek: activeReviewWeek,
      autoModelQuestions: programWeeks.find(p=>p.chaburah_id===profile?.chaburahId && p.program_id===selectedProgramId)?.auto_model_questions ?? null,
      setAutoModelQuestions: async (enabled) => {
        if (!profile?.chaburahId || !programsReady) return "Choose your chaburah and learning program first.";
        const {error: settingError}=await supabase.from("chaburah_programs")
          .update({auto_model_questions:enabled}).eq("chaburah_id",profile.chaburahId)
          .eq("program_id",selectedProgramId).select("auto_model_questions").single();
        if(settingError)return settingError.message;
        await refresh();
        return null;
      },
      programs,
      programsReady,
      hasUnsavedProgramEdits: Object.values(programEditGuards).some(Boolean),
      registerProgramEdits,
      selectedProgram,
      selectedProgramId,
      selectProgram: (id) => {
        if (!selectablePrograms(programs, programAccess).some((p) => p.id === id)) return;
        setProgramSelection({ id, userId: session?.user.id, chaburahId: profile?.chaburahId });
      },
      makeProgramDefault: async () => {
        if (!programsReady || !profile?.chaburahId) return "Join a chaburah and install the learning-program migration first.";
        const { error } = await supabase.from("chaburos").update({ default_program_id: selectedProgramId })
          .eq("id", profile.chaburahId).select("id").single();
        if (error) return error.message;
        await refresh();
        return null;
      },
      refresh,
      updateCurrentReviewWeek: async (week) => {
        if (!Number.isInteger(week) || week < 1 || week > 52) {
          return "Current review week must be between 1 and 52.";
        }
        if (!programsReady || !profile?.chaburahId) return "Join a chaburah and install the learning-program migration first.";
        const { data, error: settingsError } = await supabase
          .from("chaburah_programs").update({ current_week: week })
          .eq("chaburah_id", profile.chaburahId).eq("program_id", selectedProgramId).select("current_week").single();
        if (settingsError) return settingsError.message;
        if (!data) return "Week setting was not updated.";
        await refresh();
        return null;
      },
      joinChaburah: async (chaburahId) => {
        const { data, error: joinError } = await supabase.rpc("join_chaburah", {
          target_chaburah_id: chaburahId
        });
        if (joinError) return joinError.message;
        if (data === "pending") {
          if (session?.user.id) {
            const { data: pendingMembership } = await supabase
              .from("chaburah_members")
              .select("id")
              .eq("user_id", session.user.id)
              .eq("chaburah_id", chaburahId)
              .eq("status", "pending")
              .maybeSingle();
            if (pendingMembership?.id) {
              await supabase.rpc("notify_join_request", {
                target_membership_id: pendingMembership.id
              });
            }
          }
          await refresh();
          return "Your membership request is pending approval.";
        }
        await refreshProfile();
        await refresh();
        return null;
      },
      reviewMembershipRequest: async (membershipId, approve) => {
        const { error: membershipError } = await supabase.rpc("review_membership_request", {
          target_membership_id: membershipId,
          approve_request: approve
        });
        if (membershipError) return membershipError.message;
        await refresh();
        return approve ? "Membership approved." : "Membership request rejected.";
      },
      updateMembershipStatus: async (membershipId, status) => {
        const { error: membershipError } = await supabase.rpc("update_membership_status", {
          target_membership_id: membershipId,
          new_status: status
        });
        if (membershipError) return membershipError.message;
        await refresh();
        if (status === "active") return "Membership reactivated.";
        if (status === "suspended") return "Member suspended.";
        if (status === "left") return "Member removed.";
        return "Membership updated.";
      },
      checkReviewAnswer: async (questionId, choiceIndex) => {
        const { data, error: answerError } = await supabase.rpc("check_review_answer", {
          target_question_id: questionId,
          selected_choice_index: choiceIndex
        });
        if (answerError) throw answerError;
        const feedback = data?.[0];
        if (!feedback) throw new Error("No answer feedback was returned.");
        return {
          isCorrect: feedback.is_correct,
          explanation: feedback.explanation
        };
      },
      saveReviewSession: async (week, answers) => {
        const { error: sessionError } = await supabase.rpc("complete_review_session", {
          target_week: week === "all" ? null : week,
          target_chaburah_id: profile?.chaburahId ?? null,
          submitted_answers: answers.map((answer) => ({
            question_id: answer.questionId,
            choice_index: answer.choiceIndex
          }))
        });
        if (sessionError) return sessionError.message;
        await refresh();
        return null;
      },
      submitAskRavQuestion: async (question) => {
        if (!session?.user.id || !profile?.chaburahId) {
          return "Join a chaburah before submitting a question.";
        }
        const currentChaburah = chaburos.find((chaburah) => chaburah.id === profile.chaburahId);
        if (currentChaburah && !currentChaburah.askRavEnabled) {
          return "Ask Rav is not enabled for this chaburah.";
        }
        const { data: questionData, error: questionError } = await supabase
          .from("ask_rav_questions")
          .insert({
            chaburah_id: profile.chaburahId,
            asker_id: session.user.id,
            question
          })
          .select("id")
          .single();
        if (questionError) return questionError.message;
        if (questionData?.id) {
          await supabase.rpc("notify_ask_rav_question", {
            target_question_id: questionData.id
          });
        }
        await refresh();
        return null;
      },
      submitDiscussionMessage: async (body) => {
        if (!session?.user.id || !profile?.chaburahId) {
          return "Join a chaburah before posting in the discussion.";
        }
        const trimmedBody = body.trim();
        if (!trimmedBody) return "Write a message before posting.";
        const currentChaburah = chaburos.find((chaburah) => chaburah.id === profile.chaburahId);
        if (currentChaburah && !currentChaburah.discussionEnabled) {
          return "Discussion is not enabled for this chaburah.";
        }
        const { data: discussionData, error: discussionError } = await supabase
          .from("discussion_messages")
          .insert({
            chaburah_id: profile.chaburahId,
            author_id: session.user.id,
            body: trimmedBody
          })
          .select("id")
          .single();
        if (discussionError) return discussionError.message;
        if (discussionData?.id) {
          await supabase.rpc("notify_discussion_post", {
            target_message_id: discussionData.id
          });
        }
        await refresh();
        return null;
      },
      editDiscussionMessage: async (messageId, body) => {
        const trimmedBody = body.trim();
        if (!trimmedBody) return "Write a message before saving.";
        const { error: discussionError } = await supabase.rpc("update_discussion_message", {
          target_message_id: messageId,
          new_body: trimmedBody
        });
        if (discussionError) return discussionError.message;
        await refresh();
        return null;
      },
      deleteDiscussionMessage: async (messageId) => {
        const { error: discussionError } = await supabase.rpc("delete_discussion_message", {
          target_message_id: messageId
        });
        if (discussionError) return discussionError.message;
        await refresh();
        return "Message deleted.";
      },
      hideDiscussionMessage: async (messageId) => {
        const { error: discussionError } = await supabase
          .from("discussion_messages")
          .update({ status: "hidden" })
          .eq("id", messageId);
        if (discussionError) return discussionError.message;
        await refresh();
        return "Message hidden.";
      },
      markDiscussionRead: async () => {
        if (!profile?.chaburahId) return "Join a chaburah before marking discussion as read.";
        const { error: discussionError } = await supabase.rpc("mark_discussion_read", {
          target_chaburah_id: profile.chaburahId
        });
        if (discussionError) return discussionError.message;
        await refresh();
        return null;
      },
      markNotificationRead: async (notificationId) => {
        const { error: notificationError } = await supabase
          .from("notifications")
          .update({ read_at: new Date().toISOString() })
          .eq("id", notificationId);
        if (notificationError) return notificationError.message;
        await refresh();
        return null;
      },
      markAllNotificationsRead: async () => {
        const { error: notificationError } = await supabase
          .from("notifications")
          .update({ read_at: new Date().toISOString() })
          .is("read_at", null);
        if (notificationError) return notificationError.message;
        await refresh();
        return null;
      }
    }),
    [
      announcements,
      askRavQuestions,
      chaburos,
      chaburahMemberDirectory,
      discussionMessages,
      discussionUnreadCount,
      error,
      hydrated,
      hydratedUserId,
      learningFiles,
      loading,
      memberships,
      notifications,
      notificationUnreadCount,
      currentReviewWeek,
      activeReviewWeek,
      programWeeks,
      programs,
      programsReady,
      programEditGuards,
      registerProgramEdits,
      selectedProgram,
      selectedProgramId,
      profile?.chaburahId,
      profile?.role,
      refresh,
      refreshProfile,
      reviewQuestions,
      reviewSessions,
      session?.user.id
    ]
  );

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState() {
  const value = useContext(AppStateContext);
  if (!value) throw new Error("useAppState must be used inside AppStateProvider");
  return value;
}

function parseActionParams(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]) =>
      typeof entry === "string" ? [[key, entry]] : []
    )
  );
}
