import { ProgramSelector } from "../../src/shared/ProgramSelector";
import { useEffect, useMemo, useRef, useState } from "react";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { Platform, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import {
  Avatar,
  Button,
  Card,
  EmptyState,
  FilterChip,
  FormInput,
  IconTile,
  MetaText,
  Pill,
  Row,
  Screen,
  SectionTitle,
  StatusBanner,
  TextArea,
  styles
} from "../../src/shared/components";
import { supabase } from "../../src/lib/supabase";
import { useAuthState } from "../../src/state/AuthState";
import { useAppState } from "../../src/state/AppState";
import { buildProgramWeeks, fallbackCurrentReviewWeek } from "../../src/shared/reviewWeeks";
import { theme } from "../../src/shared/theme";
import { ReviewQuestion, Visibility } from "../../src/shared/types";
import { useRefreshOnFocus } from "../../src/shared/useRefreshOnFocus";
import { RabbiToolSwitcher } from "../../src/shared/RabbiToolSwitcher";
import { RabbiToolCards, useExpandedRabbiTools } from "../../src/shared/RabbiToolCards";
import { ChaburahReviewResults } from "../../src/shared/ChaburahReviewResults";
import { AutomaticModelQuestions } from "../../src/shared/AutomaticModelQuestions";
import { canAccessBeisMidrash, chaburahToolAccess } from "../../src/shared/permissions";

const optionCounts = [1, 2, 3, 4];
type QuestionKind = "true_false" | "multiple_choice";
type LibraryWeek = number | "all";
type LibraryKind = "all" | "model";

type RabbiHubTool = "ask-rav" | "shiur-builder" | "quick-review" | "beis-midrash";

export default function RabbiHubScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const { profile } = useAuthState();
  const scrollRef = useRef<ScrollView | null>(null);
  const { width } = useWindowDimensions();
  const expandedTools = useExpandedRabbiTools();
  const { askRavQuestions, chaburos, currentReviewWeek, loading, memberships, refresh, reviewQuestions, selectedChaburahId, selectedProgramId, programsReady, registerProgramEdits } = useAppState();
  const {autoModelQuestions,setAutoModelQuestions,selectedProgram}=useAppState();
  useRefreshOnFocus(refresh);
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [buildWeek, setBuildWeek] = useState(fallbackCurrentReviewWeek);
  const [libraryWeek, setLibraryWeek] = useState<LibraryWeek>(fallbackCurrentReviewWeek);
  const [libraryKind, setLibraryKind] = useState<LibraryKind>("all");
  const [activeTool, setActiveTool] = useState<RabbiHubTool>("quick-review");
  const [questionKind, setQuestionKind] = useState<QuestionKind>("true_false");
  const [prompt, setPrompt] = useState("");
  const [optionCount, setOptionCount] = useState(4);
  const [multipleChoiceOptions, setMultipleChoiceOptions] = useState(["", "", "", ""]);
  const [correctChoiceIndex, setCorrectChoiceIndex] = useState("0");
  const [explanation, setExplanation] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("chaburah");
  const [isModelQuestion, setIsModelQuestion] = useState(false);
  const [questionFormOffset, setQuestionFormOffset] = useState(0);
  const [stagedQuestionsOffset, setStagedQuestionsOffset] = useState(0);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    registerProgramEdits("quick-review", !!prompt.trim() || !!editingQuestionId);
    return () => registerProgramEdits("quick-review", false);
  }, [prompt, editingQuestionId, registerProgramEdits]);
  const reviewWeeks = buildProgramWeeks(selectedProgramId, currentReviewWeek);
  useEffect(() => { resetReviewForm(); setBuildWeek(currentReviewWeek); setLibraryWeek(currentReviewWeek); setMessage(""); },
    [selectedProgramId, selectedChaburahId]);
  const webQuestionWorkspace = Platform.OS === "web" && width >= 980;

  const managedChaburahId = profile?.role === "global_admin" ? selectedChaburahId : profile?.chaburahId;
  const managedChaburah = chaburos.find((chaburah) => chaburah.id === managedChaburahId);
  const askRavEnabled = managedChaburah?.askRavEnabled ?? true;
  const canAnswerAskRav = memberships.some(
    (membership) =>
      membership.userId === profile?.id &&
      membership.chaburahId === managedChaburahId &&
      membership.status === "active" &&
      membership.memberRole === "rabbi"
  );
  const visibleQuestions = useMemo(
    () =>
      canAnswerAskRav
        ? askRavQuestions.filter((question) => question.chaburahId === managedChaburahId)
        : [],
    [askRavQuestions, canAnswerAskRav, managedChaburahId]
  );
  const submittedQuestions = visibleQuestions.filter((question) => question.status === "submitted");
  const answeredQuestions = visibleQuestions.filter((question) => question.status === "answered");
  const manageableReviewQuestions = useMemo(
    () =>
      reviewQuestions.filter(
        (question) => !question.isLibraryQuestion && !question.isAutomaticModel && question.chaburahId === managedChaburahId
    ),
    [managedChaburahId, reviewQuestions]
  );
  const selectedWeekReviewQuestions = manageableReviewQuestions.filter((question) => question.week === buildWeek);
  const automaticQuestions=reviewQuestions.filter(q=>q.isAutomaticModel && q.enabled &&
    q.publicationStatus==="published" && q.chaburahId===managedChaburahId && q.week===buildWeek);
  const stagedQuestions = selectedWeekReviewQuestions.filter(
    (question) => question.publicationStatus === "draft" && !question.isLibraryQuestion
  );
  const publishedQuestions = selectedWeekReviewQuestions.filter(
    (question) => question.publicationStatus === "published" && !question.isLibraryQuestion
  );
  const publicLibraryQuestions = reviewQuestions.filter(
    (question) =>
      question.isLibraryQuestion &&
      question.enabled &&
      question.publicationStatus === "published" &&
      (libraryWeek === "all" || question.week === libraryWeek)
  );
  const buildWeekModelQuestions = reviewQuestions.filter(
    (question) =>
      question.isLibraryQuestion &&
      question.enabled &&
      question.publicationStatus === "published" &&
      question.isModelQuestion &&
      question.week === buildWeek
  );
  const currentChaburahWeekQuestions = manageableReviewQuestions.filter(
    (question) => !question.isLibraryQuestion && question.week === buildWeek && question.chaburahId === managedChaburahId
  );
  const draftLibrarySourceIds = new Set(
    currentChaburahWeekQuestions
      .filter((question) => question.publicationStatus === "draft" && question.sourceQuestionId)
      .map((question) => question.sourceQuestionId as string)
  );
  const publishedLibrarySourceIds = new Set(
    currentChaburahWeekQuestions
      .filter((question) => question.publicationStatus === "published" && question.sourceQuestionId)
      .map((question) => question.sourceQuestionId as string)
  );
  const visibleLibraryQuestions = publicLibraryQuestions.filter(
    (question) => libraryKind === "all" || question.isModelQuestion
  );
  const stagedLibraryQuestions =
    profile?.role === "global_admin"
      ? reviewQuestions.filter(
          (question) =>
            question.isLibraryQuestion &&
            question.publicationStatus === "draft" &&
            question.week === buildWeek
        )
      : [];
  const parsedChoices =
    questionKind === "true_false"
      ? ["True", "False"]
      : multipleChoiceOptions
          .slice(0, optionCount)
          .map((choice) => choice.trim());
  const correctAnswerOptions =
    questionKind === "true_false"
      ? parsedChoices
      : multipleChoiceOptions
          .slice(0, optionCount)
          .map((_choice, index) => `Option ${String.fromCharCode(65 + index)}`);

  useEffect(() => {
    setBuildWeek((week) => (week === fallbackCurrentReviewWeek ? currentReviewWeek : week));
    setLibraryWeek((week) => (week === fallbackCurrentReviewWeek ? currentReviewWeek : week));
  }, [currentReviewWeek]);

  useEffect(() => {
    const requestedTool = Array.isArray(params.tool) ? params.tool[0] : params.tool;
    if (requestedTool === "ask-rav" && askRavEnabled) {
      setActiveTool("ask-rav");
      return;
    }
    if (requestedTool === "quick-review") {
      setActiveTool(requestedTool);
    }
  }, [askRavEnabled, params.tool]);

  useEffect(() => {
    if (!askRavEnabled && activeTool === "ask-rav") {
      setActiveTool("quick-review");
    }
  }, [activeTool, askRavEnabled]);

  function updateOptionCount(count: number) {
    setOptionCount(count);
    setCorrectChoiceIndex((current) => (Number(current) >= count ? "0" : current));
  }

  function updateMultipleChoiceOption(index: number, value: string) {
    setMultipleChoiceOptions((current) => {
      const next = [...current];
      next[index] = value;
      return next;
    });
  }

  function resetReviewForm() {
    setEditingQuestionId(null);
    setQuestionKind("true_false");
    setPrompt("");
    setOptionCount(4);
    setMultipleChoiceOptions(["", "", "", ""]);
    setCorrectChoiceIndex("0");
    setExplanation("");
  }

  function scrollToQuestionForm() {
    if (webQuestionWorkspace) return;
    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ y: Math.max(questionFormOffset - 12, 0), animated: true });
    });
  }

  function scrollToDraftQuestions() {
    if (webQuestionWorkspace) return;
    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ y: Math.max(stagedQuestionsOffset - 12, 0), animated: true });
    });
  }

  async function startEditReviewQuestion(question: ReviewQuestion) {
    setSaving(true);
    setMessage("");
    const { data, error } = await supabase
      .from("review_question_answers")
      .select("correct_choice_index,explanation")
      .eq("question_id", question.id)
      .single();
    setSaving(false);
    if (error || !data) {
      setMessage(error?.message ?? "Unable to load the answer key for this question.");
      return;
    }

    const nextOptions = ["", "", "", ""];
    question.choices.slice(0, 4).forEach((choice, index) => {
      nextOptions[index] = choice;
    });

    setEditingQuestionId(question.id);
    setBuildWeek(question.week);
    setQuestionKind(question.kind);
    setPrompt(question.prompt);
    setOptionCount(question.kind === "multiple_choice" ? Math.max(1, Math.min(4, question.choices.length)) : 4);
    setMultipleChoiceOptions(nextOptions);
    setCorrectChoiceIndex(String(data.correct_choice_index));
    setExplanation(data.explanation);
    setVisibility(question.visibility);
    setIsModelQuestion(question.isModelQuestion);
    setMessage("Editing review question.");
    scrollToQuestionForm();
  }

  async function submitAnswer(questionId: string) {
    if (!profile?.id || !canAnswerAskRav || answer.trim().length < 5) return;
    setSaving(true);
    setMessage("");
    const { error } = await supabase
      .from("ask_rav_questions")
      .update({
        answer: answer.trim(),
        answered_by: profile.id,
        answered_at: new Date().toISOString(),
        status: "answered"
      })
      .eq("id", questionId);
    setSaving(false);
    if (error) {
      setMessage(error.message);
      return;
    }
    await supabase.rpc("notify_rabbi_answer", {
      target_question_id: questionId
    });
    setAnswer("");
    setActiveQuestionId(null);
    setMessage("Answer saved.");
    await refresh();
  }

  async function saveReviewQuestion() {
    if (!profile?.id) return;
    const editingQuestion = reviewQuestions.find((question) => question.id === editingQuestionId);
    const parsedWeek = buildWeek;
    const parsedCorrect = Number(correctChoiceIndex);
    if (!prompt.trim() || !explanation.trim()) {
      setMessage("Add a prompt and explanation.");
      return;
    }
    if (questionKind === "multiple_choice" && parsedChoices.some((choice) => choice.length === 0)) {
      setMessage("Fill in each selected multiple-choice option.");
      return;
    }
    if (parsedChoices.length < 2) {
      setMessage("Add a topic, prompt, at least two choices, and an explanation.");
      return;
    }
    if (!Number.isInteger(parsedWeek) || parsedWeek < 1 || parsedWeek > 52) {
      setMessage("Week must be a number from 1 to 52.");
      return;
    }
    if (!Number.isInteger(parsedCorrect) || parsedCorrect < 0 || parsedCorrect >= parsedChoices.length) {
      setMessage("Correct choice number must match one of the choices. Use 0 for the first choice.");
      return;
    }
    if (visibility === "chaburah" && !managedChaburahId) {
      setMessage("Choose or join a chaburah before creating chaburah-only questions.");
      return;
    }
    const shouldScrollToStaged = !editingQuestionId && visibility === "chaburah";

    setSaving(true);
    setMessage("");
    const questionPayload = {
        program_id: programsReady ? selectedProgramId : undefined,
        chaburah_id: visibility === "chaburah" ? managedChaburahId : null,
        topic: `Week ${parsedWeek} Review`,
        week: parsedWeek,
        prompt: prompt.trim(),
        kind: questionKind,
        choices: parsedChoices,
        visibility,
        is_library_question: visibility === "everyone",
        is_model_question: visibility === "everyone" && isModelQuestion,
        publication_status: editingQuestion?.publicationStatus ?? "draft"
    };
    const questionResult = editingQuestionId
      ? await supabase
          .from("review_questions")
          .update(questionPayload)
          .eq("id", editingQuestionId)
          .select("id")
          .single()
      : await supabase
          .from("review_questions")
          .insert({
            ...questionPayload,
            enabled: true,
            created_by: profile.id
          })
          .select("id")
          .single();

    if (questionResult.error || !questionResult.data) {
      setSaving(false);
      setMessage(questionResult.error?.message ?? "Unable to save the review question.");
      return;
    }

    const { error: answerError } = await supabase.from("review_question_answers").upsert({
      question_id: questionResult.data.id,
      correct_choice_index: parsedCorrect,
      explanation: explanation.trim()
    });
    setSaving(false);

    if (answerError) {
      setMessage(answerError.message);
      return;
    }

    resetReviewForm();
    setMessage(
      editingQuestionId
        ? "Review question updated."
        : visibility === "everyone"
          ? "Library draft saved."
          : "Draft question saved."
    );
    await refresh();
    if (shouldScrollToStaged) {
      scrollToDraftQuestions();
    }
  }

  async function cloneLibraryQuestion(questionId: string) {
    if (!managedChaburahId) {
      setMessage("Choose or join a chaburah before using a library question.");
      return;
    }
    setSaving(true);
    setMessage("");
    const { error } = await supabase.rpc("clone_review_question", {
      source_review_question_id: questionId,
      target_chaburah_id: managedChaburahId,
      target_week: buildWeek
    });
    setSaving(false);
    if (error) {
      setMessage(error.message);
      return;
    }
    setMessage(`Question copied to Week ${buildWeek} drafts.`);
    await refresh();
    scrollToDraftQuestions();
  }

  async function cloneAllModelQuestions() {
    if (!managedChaburahId) {
      setMessage("Choose or join a chaburah before using model questions.");
      return;
    }
    if (buildWeekModelQuestions.length === 0) {
      setMessage(`No model questions are available for Week ${buildWeek}.`);
      return;
    }

    setSaving(true);
    setMessage("");
    let copiedCount = 0;
    for (const question of buildWeekModelQuestions) {
      const { error } = await supabase.rpc("clone_review_question", {
        source_review_question_id: question.id,
        target_chaburah_id: managedChaburahId,
        target_week: buildWeek
      });
      if (error) {
        setSaving(false);
        setMessage(
          copiedCount > 0
            ? `${copiedCount} model question${copiedCount === 1 ? "" : "s"} added to drafts before an error: ${error.message}`
            : error.message
        );
        await refresh();
        return;
      }
      copiedCount += 1;
    }
    setSaving(false);
    setMessage(`${copiedCount} model question${copiedCount === 1 ? "" : "s"} added to Week ${buildWeek} drafts.`);
    await refresh();
    scrollToDraftQuestions();
  }

  async function publishStagedWeek() {
    if (!managedChaburahId) {
      setMessage("Choose or join a chaburah before publishing questions.");
      return;
    }
    setSaving(true);
    setMessage("");
    const { data, error } = await supabase.rpc("publish_review_week", {
      target_program_id: programsReady ? selectedProgramId : undefined,
      target_chaburah_id: managedChaburahId,
      target_week: buildWeek
    });
    setSaving(false);
    if (error) {
      setMessage(error.message);
      return;
    }
    await supabase.rpc("notify_review_questions_published", {
      target_program_id: programsReady ? selectedProgramId : undefined,
      target_chaburah_id: managedChaburahId,
      target_week: buildWeek
    });
    setMessage(`${data ?? 0} draft question${data === 1 ? "" : "s"} published for Week ${buildWeek}.`);
    await refresh();
  }

  async function publishStagedLibraryWeek() {
    setSaving(true);
    setMessage("");
    const { error } = await supabase
      .from("review_questions")
      .update({
        enabled: true,
        publication_status: "published",
        published_at: new Date().toISOString()
      })
      .eq("is_library_question", true)
      .in("id", stagedLibraryQuestions.map((q) => q.id))
      .eq("publication_status", "draft")
      .eq("week", buildWeek);
    setSaving(false);
    if (error) {
      setMessage(error.message);
      return;
    }
    setMessage(`${stagedLibraryQuestions.length} library draft question${stagedLibraryQuestions.length === 1 ? "" : "s"} published for Week ${buildWeek}.`);
    await refresh();
  }

  async function toggleReviewQuestion(question: ReviewQuestion) {
    setSaving(true);
    setMessage("");
    const { error } = await supabase.from("review_questions").update({ enabled: !question.enabled }).eq("id", question.id);
    setSaving(false);
    if (error) {
      setMessage(error.message);
      return;
    }
    setMessage(question.enabled ? "Review question disabled." : "Review question enabled.");
    await refresh();
  }

  async function removeStagedQuestion(question: ReviewQuestion) {
    if (question.publicationStatus !== "draft") return;
    setSaving(true);
    setMessage("");
    const { error } = await supabase.from("review_questions").delete().eq("id", question.id);
    setSaving(false);
    if (error) {
      setMessage(error.message);
      return;
    }
    if (editingQuestionId === question.id) {
      resetReviewForm();
    }
    setMessage("Draft question removed.");
    await refresh();
  }

  function selectTool(tool: RabbiHubTool) {
    if (tool === "beis-midrash") { router.navigate("/(tabs)/beis-midrash"); return; }
    if (tool === "shiur-builder") {
      router.navigate("/(tabs)/shiur-builder");
      return;
    }
    setActiveTool(tool);
    router.setParams({ tool });
  }

  if (!chaburahToolAccess(profile, memberships, selectedChaburahId).rabbiHub && canAccessBeisMidrash(profile, memberships)) {
    return <Redirect href="/(tabs)/beis-midrash" />;
  }
  return (
    <Screen title="Rabbi Hub" eyebrow="Questions and review library" onRefresh={refresh} refreshing={loading} scrollRef={scrollRef}
      toolbar={!expandedTools ? <RabbiToolSwitcher active={activeTool} askRavEnabled={askRavEnabled} onSelect={selectTool}
        beisMidrashEnabled={canAccessBeisMidrash(profile, memberships)} /> : undefined}
      programSelector={<ProgramSelector manage disabled={saving} unsaved={!!prompt.trim() || !!editingQuestionId} />}>
      {expandedTools ? <RabbiToolCards active={activeTool} askRavEnabled={askRavEnabled} onSelect={selectTool}
        beisMidrashEnabled={canAccessBeisMidrash(profile, memberships)} /> : null}

      <StatusBanner
        message={message}
        tone={
          message.includes("Editing")
            ? "info"
            : message.includes("saved") ||
                message.includes("published") ||
                message.includes("draft") ||
                message.includes("staged") ||
                message.includes("copied") ||
                message.includes("updated") ||
                message.includes("enabled") ||
                message.includes("disabled") ||
                message.includes("removed")
              ? "success"
              : "error"
        }
      />

      {activeTool==="quick-review" && managedChaburahId ? <AutomaticModelQuestions
        enabled={autoModelQuestions} pending={saving} programName={selectedProgram.name}
        key={"automatic-model-questions/"+managedChaburahId+"/"+selectedProgramId} week={buildWeek} questions={automaticQuestions}
        onChange={async enabled=>{
          setSaving(true);setMessage("");
          try {
            const error=await setAutoModelQuestions(enabled);
            setMessage(error??(enabled?"Automatic model questions enabled for all weeks.":"Automatic model questions disabled. Explicitly published questions are unchanged."));
          }catch {setMessage("Could not update automatic model questions. Please refresh and try again.");}
          finally {setSaving(false);}
        }}/> : null}

      {activeTool === "shiur-builder" ? (
        <Card>
          <Row>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 14, flex: 1, minWidth: 260 }}>
              <IconTile icon="layers-outline" tone="accent" size={44} />
              <View style={{ flex: 1, gap: 3 }}>
                <SectionTitle>Shiur Builder</SectionTitle>
                <Text style={styles.muted}>
                  Build longer review packets from official notes and Q&A. This is for after-shiur material, Shabbos table discussion, and a clearer take-home packet.
                </Text>
              </View>
            </View>
            <View style={{ minWidth: 160 }}>
              <Button label="Open Builder" onPress={() => router.push("/(tabs)/shiur-builder")} />
            </View>
          </Row>
        </Card>
      ) : null}

      {activeTool === "ask-rav" && askRavEnabled ? (
        <>
          <Card>
            <Row>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 14, flex: 1, minWidth: 220 }}>
                <IconTile icon="mail-unread-outline" tone="brand" size={44} />
                <View style={{ flex: 1, gap: 2 }}>
                  <SectionTitle>Ask Rav Inbox</SectionTitle>
                  <Text style={styles.muted}>
                    {managedChaburah ? managedChaburah.name : "Current chaburah"} questions that need a response.
                  </Text>
                </View>
              </View>
              <Pill label={`${submittedQuestions.length} open`} tone={submittedQuestions.length ? "accent" : "success"} />
            </Row>
          </Card>

          {submittedQuestions.length === 0 ? (
            <Card>
              <EmptyState
                icon="checkmark-done-circle-outline"
                title="No Open Questions"
                body="Submitted questions will appear here for the assigned rabbi."
              />
            </Card>
          ) : (
            submittedQuestions.map((question) => {
              const sender = question.askerName || question.askerEmail || "Unknown participant";
              return (
                <Card key={question.id}>
                  <Row>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1, minWidth: 220 }}>
                      <Avatar name={sender} size={36} />
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.body, { fontWeight: "700" }]}>{sender}</Text>
                        <MetaText>
                          From {sender} - {new Date(question.submittedAt).toLocaleDateString()}
                        </MetaText>
                      </View>
                    </View>
                    <Pill label="Submitted" tone="accent" />
                  </Row>
                  <View style={localStyles.questionBox}>
                    <Text style={styles.body}>{question.question}</Text>
                  </View>
                  {activeQuestionId === question.id ? (
                    <View style={{ gap: 10 }}>
                      <TextArea onChangeText={setAnswer} placeholder="Write the answer..." value={answer} />
                      <Row>
                        <View style={{ minWidth: 130 }}>
                          <Button disabled={saving || answer.trim().length < 5} label="Save Answer" onPress={() => submitAnswer(question.id)} />
                        </View>
                        <View style={{ minWidth: 100 }}>
                          <Button label="Cancel" onPress={() => setActiveQuestionId(null)} variant="ghost" />
                        </View>
                      </Row>
                    </View>
                  ) : (
                    <View style={{ alignSelf: "flex-start" }}>
                      <Button
                        label="Answer Question"
                        icon="create-outline"
                        onPress={() => {
                          setActiveQuestionId(question.id);
                          setAnswer("");
                        }}
                        variant="secondary"
                      />
                    </View>
                  )}
                </Card>
              );
            })
          )}

          <Card>
            <SectionTitle icon="checkmark-circle-outline">Recently Answered</SectionTitle>
            {answeredQuestions.slice(0, 4).map((question) => (
              <View key={question.id} style={localStyles.answeredRow}>
                <MetaText>{new Date(question.answeredAt ?? question.submittedAt).toLocaleDateString()}</MetaText>
                <Text style={[styles.body, { fontWeight: "600" }]}>{question.question}</Text>
                {question.answer ? <Text style={styles.muted}>{question.answer}</Text> : null}
              </View>
            ))}
            {answeredQuestions.length === 0 ? <Text style={styles.muted}>No answered questions yet.</Text> : null}
          </Card>
        </>
      ) : null}

      {activeTool === "quick-review" && webQuestionWorkspace ? (
        <View style={localStyles.webWorkspace}>
          <Card>
            <Row>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 14, flex: 1, minWidth: 320 }}>
                <IconTile icon="help-circle-outline" tone="brand" size={44} />
                <View style={{ flex: 1, gap: 2 }}>
                  <SectionTitle>Quick Review Question Workspace</SectionTitle>
                  <Text style={styles.muted}>
                    Build short weekly quiz questions for participants to answer in the Review tab.
                  </Text>
                </View>
              </View>
              <Pill label={`Week ${buildWeek}`} tone="primary" />
            </Row>
            <View style={{ gap: 8 }}>
              <MetaText>Build Questions For</MetaText>
              <View style={localStyles.webChipRow}>
                {reviewWeeks.map((reviewWeek) => (
                  <FilterChip
                    key={reviewWeek}
                    label={`Week ${reviewWeek}`}
                    onPress={() => setBuildWeek(reviewWeek)}
                    selected={buildWeek === reviewWeek}
                  />
                ))}
              </View>
            </View>
            <Row>
              <Pill label={`${stagedQuestions.length} drafts`} tone={stagedQuestions.length ? "accent" : "neutral"} />
              <Pill label={`${publishedQuestions.length} published`} tone={publishedQuestions.length ? "success" : "neutral"} />
              <Pill label={`${buildWeekModelQuestions.length} model`} tone={buildWeekModelQuestions.length ? "accent" : "neutral"} />
            </Row>
          </Card>

          <View style={localStyles.webQuestionColumns}>
            <View style={localStyles.webBuilderColumn} onLayout={(event) => setQuestionFormOffset(event.nativeEvent.layout.y)}>
              <Card>
                <SectionTitle icon="create-outline">{editingQuestionId ? "Edit Review Question" : "Create Draft Question"}</SectionTitle>
                <Text style={styles.muted}>New questions are saved as drafts and are not visible to participants until you publish them.</Text>
                {profile?.role === "global_admin" ? (
                  <View style={localStyles.webChipRow}>
                    <FilterChip label="Public Library" onPress={() => setVisibility("everyone")} selected={visibility === "everyone"} />
                    <FilterChip
                      label="Current Chaburah"
                      onPress={() => {
                        setVisibility("chaburah");
                        setIsModelQuestion(false);
                      }}
                      selected={visibility === "chaburah"}
                    />
                  </View>
                ) : null}
                {profile?.role === "global_admin" && visibility === "everyone" ? (
                  <View style={{ gap: 8 }}>
                    <MetaText>Library Use</MetaText>
                    <Text style={styles.muted}>Model questions are quick defaults rabbonim can add to drafts when they do not have time to build a full set.</Text>
                    <View style={localStyles.webChipRow}>
                      <FilterChip label="Model Question" onPress={() => setIsModelQuestion(true)} selected={isModelQuestion} />
                      <FilterChip label="Regular Library" onPress={() => setIsModelQuestion(false)} selected={!isModelQuestion} />
                    </View>
                  </View>
                ) : null}
                <MetaText>Saving to Week {buildWeek}. Current week is Week {currentReviewWeek}.</MetaText>
                <View style={{ gap: 8 }}>
                  <MetaText>Question Type</MetaText>
                  <View style={localStyles.webChipRow}>
                    <FilterChip
                      label="True / False"
                      onPress={() => {
                        setQuestionKind("true_false");
                        setCorrectChoiceIndex("0");
                      }}
                      selected={questionKind === "true_false"}
                    />
                    <FilterChip
                      label="Multiple Choice"
                      onPress={() => {
                        setQuestionKind("multiple_choice");
                        setCorrectChoiceIndex("0");
                      }}
                      selected={questionKind === "multiple_choice"}
                    />
                  </View>
                </View>
                <TextArea
                  onChangeText={setPrompt}
                  placeholder="Write the review question exactly as participants should see it..."
                  value={prompt}
                />
                {questionKind === "multiple_choice" ? (
                  <View style={{ gap: 8 }}>
                    <MetaText>How many answer options?</MetaText>
                    <View style={localStyles.webChipRow}>
                      {optionCounts.map((count) => (
                        <FilterChip
                          key={count}
                          label={`${count}`}
                          onPress={() => updateOptionCount(count)}
                          selected={optionCount === count}
                        />
                      ))}
                    </View>
                    {multipleChoiceOptions.slice(0, optionCount).map((option, index) => (
                      <FormInput
                        key={index}
                        onChangeText={(value) => updateMultipleChoiceOption(index, value)}
                        placeholder={`Option ${String.fromCharCode(65 + index)}`}
                        value={option}
                      />
                    ))}
                  </View>
                ) : null}
                <View style={{ gap: 8 }}>
                  <MetaText>Correct Answer</MetaText>
                  <View style={localStyles.webChipRow}>
                    {correctAnswerOptions.map((choice, index) => (
                      <FilterChip
                        key={`${choice}-${index}`}
                        label={questionKind === "multiple_choice" ? String.fromCharCode(65 + index) : choice}
                        onPress={() => setCorrectChoiceIndex(String(index))}
                        selected={correctChoiceIndex === String(index)}
                      />
                    ))}
                  </View>
                </View>
                <TextArea onChangeText={setExplanation} placeholder="Explanation shown after the answer" value={explanation} />
                <Button
                  disabled={saving}
                  label={saving ? "Saving..." : editingQuestionId ? "Save Changes" : visibility === "everyone" ? "Save Library Draft" : "Save Draft Question"}
                  onPress={saveReviewQuestion}
                />
                {editingQuestionId ? <Button label="Cancel Edit" onPress={resetReviewForm} variant="ghost" /> : null}
              </Card>
            </View>

            <View style={localStyles.webListColumn} onLayout={(event) => setStagedQuestionsOffset(event.nativeEvent.layout.y)}>
              <Card>
                <SectionTitle icon="document-text-outline">Draft Questions</SectionTitle>
                <Row>
                  <Text style={styles.muted}>Week {buildWeek} drafts are private until published.</Text>
                  <Pill label={`${stagedQuestions.length} drafts`} tone={stagedQuestions.length ? "accent" : "neutral"} />
                </Row>
                <Button
                  disabled={saving || !managedChaburahId || buildWeekModelQuestions.length === 0}
                  label={saving ? "Adding..." : `Add All Week ${buildWeek} Model Questions (${buildWeekModelQuestions.length})`}
                  onPress={cloneAllModelQuestions}
                  variant="secondary"
                />
                {stagedQuestions.length === 0 ? (
                  <Text style={styles.muted}>No draft questions for this week yet. Create one or use the public library below.</Text>
                ) : null}
                {stagedQuestions.length > 0 ? (
                  <ScrollView style={localStyles.webQuestionList} nestedScrollEnabled>
                    <View style={{ gap: 12 }}>
                      {stagedQuestions.map((question, index) => (
                        <ReviewQuestionManagerRow
                          key={question.id}
                          compact
                          index={index}
                          question={question}
                          saving={saving}
                          onEdit={startEditReviewQuestion}
                          onRemove={removeStagedQuestion}
                          onToggle={toggleReviewQuestion}
                        />
                      ))}
                    </View>
                  </ScrollView>
                ) : null}
                {stagedQuestions.length > 0 ? (
                  <Button
                    disabled={saving}
                    label={saving ? "Publishing..." : `Publish Week ${buildWeek}`}
                    onPress={publishStagedWeek}
                  />
                ) : null}
              </Card>
            </View>

            <View style={localStyles.webListColumn}>
              <Card>
                <SectionTitle icon="checkmark-done-outline">Questions You Published</SectionTitle>
                <Row>
                  <Text style={styles.muted}>Live for participants to review.</Text>
                  <Pill label={`${publishedQuestions.length} published`} tone={publishedQuestions.length ? "success" : "neutral"} />
                </Row>
                {publishedQuestions.length === 0 ? (
                  <Text style={styles.muted}>No explicitly published questions for this week yet.</Text>
                ) : null}
                {publishedQuestions.length > 0 ? (
                  <ScrollView style={localStyles.webQuestionList} nestedScrollEnabled>
                    <View style={{ gap: 12 }}>
                      {publishedQuestions.map((question, index) => (
                        <ReviewQuestionManagerRow
                          key={question.id}
                          compact
                          index={index}
                          question={question}
                          saving={saving}
                          onEdit={startEditReviewQuestion}
                          onRemove={removeStagedQuestion}
                          onToggle={toggleReviewQuestion}
                        />
                      ))}
                    </View>
                  </ScrollView>
                ) : null}
              </Card>
            </View>
          </View>

          {profile?.role === "global_admin" ? (
            <Card>
              <SectionTitle icon="library-outline">Draft Library Questions</SectionTitle>
              <Row>
                <Text style={styles.muted}>These Week {buildWeek} public-library questions are saved as drafts and are not visible to participants yet.</Text>
                <Pill label={`${stagedLibraryQuestions.length} drafts`} tone={stagedLibraryQuestions.length ? "accent" : "neutral"} />
              </Row>
              {stagedLibraryQuestions.length === 0 ? (
                <Text style={styles.muted}>No draft public-library questions for this week yet.</Text>
              ) : null}
              {stagedLibraryQuestions.length > 0 ? (
                <ScrollView style={{ maxHeight: 360 }} nestedScrollEnabled>
                  <View style={{ gap: 12 }}>
                    {stagedLibraryQuestions.map((question, index) => (
                      <ReviewQuestionManagerRow
                        key={question.id}
                        index={index}
                        question={question}
                        saving={saving}
                        onEdit={startEditReviewQuestion}
                        onRemove={removeStagedQuestion}
                        onToggle={toggleReviewQuestion}
                      />
                    ))}
                  </View>
                </ScrollView>
              ) : null}
              {stagedLibraryQuestions.length > 0 ? (
                <Button
                  disabled={saving}
                  label={saving ? "Publishing..." : `Publish Library Week ${buildWeek}`}
                  onPress={publishStagedLibraryWeek}
                />
              ) : null}
            </Card>
          ) : null}

          <Card>
            <SectionTitle icon="globe-outline">Public Question Library</SectionTitle>
            <Row>
              <View style={{ flex: 1, minWidth: 320 }}>
                <Text style={styles.muted}>
                  Browse published public library questions, including model and regular questions, and copy useful ones into Week {buildWeek} drafts.
                </Text>
              </View>
              <Pill label={`${visibleLibraryQuestions.length} shown`} tone="accent" />
            </Row>
            <View style={localStyles.webLibraryControls}>
              <View style={{ gap: 8 }}>
                <MetaText>Question Type</MetaText>
                <View style={localStyles.webChipRow}>
                  <FilterChip label="All" onPress={() => setLibraryKind("all")} selected={libraryKind === "all"} />
                  <FilterChip label="Model Questions" onPress={() => setLibraryKind("model")} selected={libraryKind === "model"} />
                </View>
              </View>
              <View style={{ gap: 8, flex: 1 }}>
                <MetaText>Browse Library From</MetaText>
                <View style={localStyles.webChipRow}>
                  <FilterChip label="All Weeks" onPress={() => setLibraryWeek("all")} selected={libraryWeek === "all"} />
                  {reviewWeeks.map((reviewWeek) => (
                    <FilterChip
                      key={reviewWeek}
                      label={`Week ${reviewWeek}`}
                      onPress={() => setLibraryWeek(reviewWeek)}
                      selected={libraryWeek === reviewWeek}
                    />
                  ))}
                </View>
              </View>
            </View>
            {publicLibraryQuestions.length === 0 ? (
              <Text style={styles.muted}>No published public library questions match this week yet.</Text>
            ) : null}
            {publicLibraryQuestions.length > 0 && visibleLibraryQuestions.length === 0 ? (
              <Text style={styles.muted}>No model questions match this library week yet.</Text>
            ) : null}
            {visibleLibraryQuestions.length > 0 ? (
              <ScrollView style={{ maxHeight: 420 }} nestedScrollEnabled>
                <View style={localStyles.webLibraryGrid}>
                  {visibleLibraryQuestions.map((question) => {
                    const inDraft = draftLibrarySourceIds.has(question.id);
                    const isPublished = publishedLibrarySourceIds.has(question.id);
                    const alreadyUsed = inDraft || isPublished;
                    return (
                      <View key={question.id} style={localStyles.webLibraryItem}>
                        <Row>
                          <View style={{ flex: 1, minWidth: 220 }}>
                            <Text style={[styles.body, { fontWeight: "700" }]}>{question.prompt}</Text>
                            <MetaText>
                              Week {question.week} - {question.kind === "true_false" ? "True / False" : "Multiple Choice"}
                            </MetaText>
                          </View>
                          <View style={localStyles.webChipRow}>
                            {question.isModelQuestion ? <Pill label="Model" tone="accent" /> : null}
                            {inDraft ? <Pill label="In Draft" tone="accent" /> : null}
                            {isPublished ? <Pill label="Published" tone="success" /> : null}
                            <Pill label="Library" tone="primary" />
                          </View>
                        </Row>
                        <Row>
                          <MetaText>{alreadyUsed ? `Already added to Week ${buildWeek}` : `Copies into Week ${buildWeek}`}</MetaText>
                          <View style={localStyles.webChipRow}>
                            <Button
                              disabled={saving || !managedChaburahId || alreadyUsed}
                              label={isPublished ? "Published" : inDraft ? "In Draft" : "Use Question"}
                              onPress={() => cloneLibraryQuestion(question.id)}
                              variant={alreadyUsed ? "ghost" : "secondary"}
                            />
                            {profile?.role === "global_admin" ? (
                              <Button disabled={saving} label="Edit Library" onPress={() => startEditReviewQuestion(question)} variant="ghost" />
                            ) : null}
                          </View>
                        </Row>
                      </View>
                    );
                  })}
                </View>
              </ScrollView>
            ) : null}
          </Card>
        </View>
      ) : activeTool === "quick-review" ? (
        <>
          <Card>
            <Row>
              <View style={{ flex: 1, minWidth: 220 }}>
                <SectionTitle icon="help-circle-outline">Review Question Builder</SectionTitle>
                <Text style={styles.muted}>
                  Build a draft set for your chaburah, then publish the week when the questions are ready.
                </Text>
              </View>
              <Pill label={`Week ${buildWeek}`} tone="primary" />
            </Row>
            <View style={{ gap: 8 }}>
              <MetaText>Build Questions For</MetaText>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {reviewWeeks.map((reviewWeek) => (
                  <FilterChip
                    key={reviewWeek}
                    label={`Week ${reviewWeek}`}
                    onPress={() => setBuildWeek(reviewWeek)}
                    selected={buildWeek === reviewWeek}
                  />
                ))}
              </View>
            </View>
            <Row>
              <Pill label={`${stagedQuestions.length} drafts`} tone={stagedQuestions.length ? "accent" : "neutral"} />
              <Pill label={`${publishedQuestions.length} published`} tone={publishedQuestions.length ? "success" : "neutral"} />
            </Row>
          </Card>

          <View onLayout={(event) => setQuestionFormOffset(event.nativeEvent.layout.y)}>
            <Card>
              <SectionTitle icon="create-outline">{editingQuestionId ? "Edit Review Question" : "Create Draft Question"}</SectionTitle>
              <Text style={styles.muted}>New questions are saved as drafts and are not visible to participants until you publish them.</Text>
              {profile?.role === "global_admin" ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  <FilterChip label="Public Library" onPress={() => setVisibility("everyone")} selected={visibility === "everyone"} />
                  <FilterChip
                    label="Current Chaburah"
                    onPress={() => {
                      setVisibility("chaburah");
                      setIsModelQuestion(false);
                    }}
                    selected={visibility === "chaburah"}
                  />
                </View>
              ) : null}
              {profile?.role === "global_admin" && visibility === "everyone" ? (
                <View style={{ gap: 8 }}>
                  <MetaText>Library Use</MetaText>
                  <Text style={styles.muted}>Model questions are quick defaults rabbonim can add to drafts when they do not have time to build a full set.</Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    <FilterChip label="Model Question" onPress={() => setIsModelQuestion(true)} selected={isModelQuestion} />
                    <FilterChip label="Regular Library" onPress={() => setIsModelQuestion(false)} selected={!isModelQuestion} />
                  </View>
                </View>
              ) : null}
              <MetaText>Saving to Week {buildWeek}. Current week is Week {currentReviewWeek}.</MetaText>
              <View style={{ gap: 8 }}>
                <MetaText>Question Type</MetaText>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  <FilterChip
                    label="True / False"
                    onPress={() => {
                      setQuestionKind("true_false");
                      setCorrectChoiceIndex("0");
                    }}
                    selected={questionKind === "true_false"}
                  />
                  <FilterChip
                    label="Multiple Choice"
                    onPress={() => {
                      setQuestionKind("multiple_choice");
                      setCorrectChoiceIndex("0");
                    }}
                    selected={questionKind === "multiple_choice"}
                  />
                </View>
              </View>
              <TextArea
                onChangeText={setPrompt}
                placeholder="Write the review question exactly as participants should see it..."
                value={prompt}
              />
              {questionKind === "multiple_choice" ? (
                <View style={{ gap: 8 }}>
                  <MetaText>How many answer options?</MetaText>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    {optionCounts.map((count) => (
                      <FilterChip
                        key={count}
                        label={`${count}`}
                        onPress={() => updateOptionCount(count)}
                        selected={optionCount === count}
                      />
                    ))}
                  </View>
                  {multipleChoiceOptions.slice(0, optionCount).map((option, index) => (
                    <FormInput
                      key={index}
                      onChangeText={(value) => updateMultipleChoiceOption(index, value)}
                      placeholder={`Option ${String.fromCharCode(65 + index)}`}
                      value={option}
                    />
                  ))}
                </View>
              ) : null}
              <View style={{ gap: 8 }}>
                <MetaText>Correct Answer</MetaText>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {correctAnswerOptions.map((choice, index) => (
                    <FilterChip
                      key={`${choice}-${index}`}
                      label={questionKind === "multiple_choice" ? String.fromCharCode(65 + index) : choice}
                      onPress={() => setCorrectChoiceIndex(String(index))}
                      selected={correctChoiceIndex === String(index)}
                    />
                  ))}
                </View>
              </View>
              <TextArea onChangeText={setExplanation} placeholder="Explanation shown after the answer" value={explanation} />
              <Button
                disabled={saving}
                label={saving ? "Saving..." : editingQuestionId ? "Save Changes" : visibility === "everyone" ? "Save Library Draft" : "Save Draft Question"}
                onPress={saveReviewQuestion}
              />
              {editingQuestionId ? <Button label="Cancel Edit" onPress={resetReviewForm} variant="ghost" /> : null}
            </Card>
          </View>

          <View onLayout={(event) => setStagedQuestionsOffset(event.nativeEvent.layout.y)}>
            <Card>
              <SectionTitle icon="document-text-outline">Draft Questions</SectionTitle>
              <Row>
                <Text style={styles.muted}>These Week {buildWeek} questions are saved as drafts and are not visible to participants yet.</Text>
                <Pill label={`${stagedQuestions.length} drafts`} tone={stagedQuestions.length ? "accent" : "neutral"} />
              </Row>
              {stagedQuestions.length === 0 ? (
                <Text style={styles.muted}>No draft questions for this week yet. Create one or use the public library below.</Text>
              ) : null}
              {stagedQuestions.length > 0 ? (
                <ScrollView style={{ maxHeight: 420 }} nestedScrollEnabled>
                  <View style={{ gap: 12 }}>
                    {stagedQuestions.map((question, index) => (
                      <ReviewQuestionManagerRow
                        key={question.id}
                        index={index}
                        question={question}
                        saving={saving}
                        onEdit={startEditReviewQuestion}
                        onRemove={removeStagedQuestion}
                        onToggle={toggleReviewQuestion}
                      />
                    ))}
                  </View>
                </ScrollView>
              ) : null}
              {stagedQuestions.length > 0 ? (
                <Button
                  disabled={saving}
                  label={saving ? "Publishing..." : `Publish Week ${buildWeek}`}
                  onPress={publishStagedWeek}
                />
              ) : null}
            </Card>
          </View>

          {profile?.role === "global_admin" ? (
            <Card>
              <SectionTitle icon="library-outline">Draft Library Questions</SectionTitle>
              <Row>
                <Text style={styles.muted}>These Week {buildWeek} public-library questions are saved as drafts and are not visible to participants yet.</Text>
                <Pill label={`${stagedLibraryQuestions.length} drafts`} tone={stagedLibraryQuestions.length ? "accent" : "neutral"} />
              </Row>
              {stagedLibraryQuestions.length === 0 ? (
                <Text style={styles.muted}>No draft public-library questions for this week yet.</Text>
              ) : null}
              {stagedLibraryQuestions.map((question, index) => (
                <ReviewQuestionManagerRow
                  key={question.id}
                  index={index}
                  question={question}
                  saving={saving}
                  onEdit={startEditReviewQuestion}
                  onRemove={removeStagedQuestion}
                  onToggle={toggleReviewQuestion}
                />
              ))}
              {stagedLibraryQuestions.length > 0 ? (
                <Button
                  disabled={saving}
                  label={saving ? "Publishing..." : `Publish Library Week ${buildWeek}`}
                  onPress={publishStagedLibraryWeek}
                />
              ) : null}
            </Card>
          ) : null}

          <Card>
            <SectionTitle icon="sparkles-outline">Model Questions</SectionTitle>
            <Row>
              <View style={{ flex: 1, minWidth: 220 }}>
                <Text style={styles.muted}>Add the model questions to Week {buildWeek} drafts. You can review them before publishing.</Text>
              </View>
              <Pill label={`${buildWeekModelQuestions.length} model`} tone={buildWeekModelQuestions.length ? "accent" : "neutral"} />
            </Row>
            <Button
              disabled={saving || !managedChaburahId || buildWeekModelQuestions.length === 0}
              label={saving ? "Adding..." : `Add All Week ${buildWeek} Model Questions to Drafts (${buildWeekModelQuestions.length})`}
              onPress={cloneAllModelQuestions}
              variant="secondary"
            />
            {buildWeekModelQuestions.length === 0 ? (
              <Text style={styles.muted}>No model questions match Week {buildWeek} yet.</Text>
            ) : null}
          </Card>

          <Card>
            <SectionTitle icon="globe-outline">Public Question Library</SectionTitle>
            <Row>
              <View style={{ flex: 1, minWidth: 220 }}>
                <Text style={styles.muted}>
                  Browse all published public library questions, including model and regular questions, and copy useful ones into Week {buildWeek} drafts.
                </Text>
              </View>
              <Pill
                label={`${visibleLibraryQuestions.length} shown`}
                tone="accent"
              />
            </Row>
            <View style={{ gap: 8 }}>
              <MetaText>Question Type</MetaText>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                <FilterChip label="All" onPress={() => setLibraryKind("all")} selected={libraryKind === "all"} />
                <FilterChip label="Model Questions" onPress={() => setLibraryKind("model")} selected={libraryKind === "model"} />
              </View>
            </View>
            <View style={{ gap: 8 }}>
              <MetaText>Browse Library From</MetaText>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                <FilterChip label="All Weeks" onPress={() => setLibraryWeek("all")} selected={libraryWeek === "all"} />
                {reviewWeeks.map((reviewWeek) => (
                  <FilterChip
                    key={reviewWeek}
                    label={`Week ${reviewWeek}`}
                    onPress={() => setLibraryWeek(reviewWeek)}
                    selected={libraryWeek === reviewWeek}
                  />
                ))}
              </View>
            </View>
            {publicLibraryQuestions.length === 0 ? (
              <Text style={styles.muted}>No published public library questions match this week yet.</Text>
            ) : null}
            {publicLibraryQuestions.length > 0 && visibleLibraryQuestions.length === 0 ? (
              <Text style={styles.muted}>No model questions match this library week yet.</Text>
            ) : null}
            {visibleLibraryQuestions.length > 0 ? (
              <ScrollView style={{ maxHeight: 420 }} nestedScrollEnabled>
                <View style={{ gap: 12 }}>
                  {visibleLibraryQuestions.map((question) => {
                    const inDraft = draftLibrarySourceIds.has(question.id);
                    const isPublished = publishedLibrarySourceIds.has(question.id);
                    const alreadyUsed = inDraft || isPublished;
                    return (
                      <View key={question.id} style={localStyles.compactQuestionRow}>
                        <Row>
                          <View style={{ flex: 1, minWidth: 220 }}>
                            <Text style={[styles.body, { fontWeight: "700" }]}>{question.prompt}</Text>
                            <MetaText>
                              Week {question.week} - {question.kind === "true_false" ? "True / False" : "Multiple Choice"}
                            </MetaText>
                          </View>
                          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                            {question.isModelQuestion ? <Pill label="Model" tone="accent" /> : null}
                            {inDraft ? <Pill label="In Draft" tone="accent" /> : null}
                            {isPublished ? <Pill label="Published" tone="success" /> : null}
                            <Pill label="Library" tone="primary" />
                          </View>
                        </Row>
                        <Row>
                          <MetaText>{alreadyUsed ? `Already added to Week ${buildWeek}` : `Copies into Week ${buildWeek}`}</MetaText>
                          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                            <Button
                              disabled={saving || !managedChaburahId || alreadyUsed}
                              label={isPublished ? "Published" : inDraft ? "In Draft" : "Use Question"}
                              onPress={() => cloneLibraryQuestion(question.id)}
                              variant={alreadyUsed ? "ghost" : "secondary"}
                            />
                            {profile?.role === "global_admin" ? (
                              <Button disabled={saving} label="Edit Library" onPress={() => startEditReviewQuestion(question)} variant="ghost" />
                            ) : null}
                          </View>
                        </Row>
                      </View>
                    );
                  })}
                </View>
              </ScrollView>
            ) : null}
          </Card>

          <Card>
            <SectionTitle icon="checkmark-done-outline">Questions You Published</SectionTitle>
            <Row>
              <Text style={styles.muted}>These Week {buildWeek} questions are live for participants to review.</Text>
              <Pill label={`${publishedQuestions.length} published`} tone={publishedQuestions.length ? "success" : "neutral"} />
            </Row>
            {publishedQuestions.length === 0 ? (
              <Text style={styles.muted}>No explicitly published questions for this week yet.</Text>
            ) : null}
            {publishedQuestions.map((question, index) => (
              <ReviewQuestionManagerRow
                key={question.id}
                index={index}
                question={question}
                saving={saving}
                onEdit={startEditReviewQuestion}
                onRemove={removeStagedQuestion}
                onToggle={toggleReviewQuestion}
              />
            ))}
          </Card>
        </>
      ) : null}
      {activeTool === "quick-review" && managedChaburahId && chaburahToolAccess(profile, memberships, selectedChaburahId).rabbiHub ?
        <ChaburahReviewResults key={`chaburah-results/${managedChaburahId}/${selectedProgramId}`} chaburahId={managedChaburahId}
          programId={selectedProgramId} weeks={reviewWeeks} refreshing={loading} /> : null}
    </Screen>
  );
}

function ReviewQuestionManagerRow({
  compact = false,
  index,
  question,
  saving,
  onEdit,
  onRemove,
  onToggle
}: {
  compact?: boolean;
  index: number;
  question: ReviewQuestion;
  saving: boolean;
  onEdit: (question: ReviewQuestion) => void;
  onRemove: (question: ReviewQuestion) => void;
  onToggle: (question: ReviewQuestion) => void;
}) {
  const staged = question.publicationStatus === "draft";
  return (
    <View style={[localStyles.compactQuestionRow, compact && { padding: 12 }]}>
      <Row>
        <View style={{ flex: 1, minWidth: compact ? 160 : 220, gap: 2 }}>
          <MetaText>
            Question {index + 1} - {question.kind === "true_false" ? "True / False" : "Multiple Choice"}
          </MetaText>
          <Text style={[styles.body, { fontWeight: "700" }]}>{question.prompt}</Text>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
          <Pill
            label={question.publicationStatus === "published" ? "Published" : "Draft"}
            tone={question.publicationStatus === "published" ? "success" : "accent"}
          />
          {!staged ? <Pill label={question.enabled ? "Enabled" : "Disabled"} tone={question.enabled ? "success" : "danger"} /> : null}
        </View>
      </Row>
      <Row>
        <MetaText>{question.sourceQuestionId ? "Copied from public library" : "Original question"}</MetaText>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button disabled={saving} label="View/Edit" onPress={() => onEdit(question)} variant="secondary" />
          {staged ? (
            <Button disabled={saving} label="Remove" onPress={() => onRemove(question)} variant="ghost" />
          ) : (
            <Button
              disabled={saving}
              label={question.enabled ? "Disable" : "Enable"}
              onPress={() => onToggle(question)}
              variant="ghost"
            />
          )}
        </View>
      </Row>
    </View>
  );
}

const localStyles = StyleSheet.create({
  questionBox: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.borderSoft,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    padding: 12
  },
  answeredRow: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.borderSoft,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    gap: 4,
    padding: 12
  },
  compactQuestionRow: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    gap: 10,
    padding: 14
  },
  webBuilderColumn: {
    flex: 1.28,
    minWidth: 340
  },
  webChipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8
  },
  webLibraryControls: {
    alignItems: "flex-start",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.md
  },
  webLibraryGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.md,
    paddingRight: 2
  },
  webLibraryItem: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    flexBasis: 320,
    flexGrow: 1,
    gap: theme.spacing.sm,
    padding: theme.spacing.md
  },
  webListColumn: {
    flex: 1,
    minWidth: 280
  },
  webQuestionColumns: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: theme.spacing.md
  },
  webQuestionList: {
    maxHeight: 560
  },
  webWorkspace: {
    gap: theme.spacing.md,
    width: "100%"
  }
});
