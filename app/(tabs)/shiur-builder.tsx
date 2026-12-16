import { ProgramSelector } from "../../src/shared/ProgramSelector";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Image, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  Button,
  Card,
  FilterChip,
  FormInput,
  MetaText,
  Pill,
  Row,
  Screen,
  SectionTitle,
  StatusBanner,
  styles
} from "../../src/shared/components";
import { supabase } from "../../src/lib/supabase";
import { formatSupabaseError } from "../../src/lib/errors";
import { theme } from "../../src/shared/theme";
import { buildProgramWeeks, fallbackCurrentReviewWeek } from "../../src/shared/reviewWeeks";
import { ContentChunk, ContentChunkLink, ContentSourceType, ReviewPacket, ReviewPacketCoverage } from "../../src/shared/types";
import { useAppState } from "../../src/state/AppState";
import { useAuthState } from "../../src/state/AuthState";
import { printPacket } from "../../src/shared/packetPrint";
import { includesChunkHeading, PacketHeadingOptions } from "../../src/shared/packetHeadings";
import { belongsToProgram, SUMMER_PROGRAM, WINTER_PROGRAM } from "../../src/shared/learningPrograms";
import { PaceReference } from "../../src/shared/PaceReference";
import { chunkDisplayCode } from "../../src/shared/chunkLabels";
import { readRichContent } from "../../src/shared/documentContent";
import { ImportDocument } from "../../src/shared/ImportDocument";
import { shiurBuilderLayout } from "../../src/shared/responsiveLayout";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RabbiToolSwitcher } from "../../src/shared/RabbiToolSwitcher";
import { RabbiToolCards, useExpandedRabbiTools } from "../../src/shared/RabbiToolCards";
import { PacketDocumentHeader } from "../../src/shared/PacketDocumentHeader";
import { canAccessBeisMidrash } from "../../src/shared/permissions";
import { hebrewSectionLabels, loadMaterialLanguage, MaterialLanguage, materialLanguageName, materialTextStyle } from "../../src/shared/materialLanguages";
import { buildPublishedCategoryTitle, defaultPacketTitle } from "../../src/shared/packetTitles";
import { useMaterialLanguagePreference } from "../../src/shared/useMaterialLanguagePreference";
import { NoteMaterialMenu } from "../../src/shared/NoteMaterialMenu";

type BuilderCategory = Extract<ContentSourceType, "notes" | "qa" | "source">;
type PacketListItem = ReviewPacket & { categories: BuilderCategory[]; itemCount: number };
type PreviewSizeMode = "compact" | "wide" | "full";

const builderCategories: { key: BuilderCategory; label: string; packetLabel: string }[] = [
  { key: "notes", label: "Review Notes", packetLabel: "My Review Notes Packet" },
  { key: "qa", label: "Q&A", packetLabel: "My Q&A Packet" },
  { key: "source", label: "Source Sheets", packetLabel: "My Source Sheets Packet" }
];

export default function ShiurBuilderScreen() {
  const router = useRouter();
  const { height, width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const layout = shiurBuilderLayout(width, height);
  const expandedTools = useExpandedRabbiTools();
  const [activePane, setActivePane] = useState<"official" | "packet">("official");
  const [showSavedPackets, setShowSavedPackets] = useState(false);
  const { chaburos, currentReviewWeek, refresh, selectedChaburahId, selectedProgramId, selectedProgram, programsReady, registerProgramEdits, memberships } = useAppState();
  const loadSequence = useRef(0);
  const previousBuilderContext = useRef("");
  const { profile } = useAuthState();
  const [chunks, setChunks] = useState<ContentChunk[]>([]);
  const languagePreference = useMaterialLanguagePreference(profile?.id);
  const { language: contentLanguage, setLanguage: setContentLanguage } = languagePreference;
  const [missingTranslations, setMissingTranslations] = useState({ notes: 0, qa: 0 });
  const [links, setLinks] = useState<ContentChunkLink[]>([]);
  const [packets, setPackets] = useState<PacketListItem[]>([]);
  const [coverageRows, setCoverageRows] = useState<ReviewPacketCoverage[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activePacketId, setActivePacketId] = useState<string | null>(null);
  const [activePacketStatus, setActivePacketStatus] = useState<ReviewPacket["status"]>("draft");
  const [editingPublishedPacket, setEditingPublishedPacket] = useState(false);
  const [chunkHeadingOptions, setChunkHeadingOptions] = useState<PacketHeadingOptions>({});
  const [publishedEditSnapshot, setPublishedEditSnapshot] = useState<{ chunkIds: string[]; title: string; week: number; chunkHeadingOptions: PacketHeadingOptions } | null>(null);
  const [previewChunkId, setPreviewChunkId] = useState<string | null>(null);
  const [previewChunkListIds, setPreviewChunkListIds] = useState<string[] | null>(null);
  const [previewSectionKey, setPreviewSectionKey] = useState<string | null>(null);
  const [packetPreviewChunkId, setPacketPreviewChunkId] = useState<string | null>(null);
  const [previewingPacket, setPreviewingPacket] = useState(false);
  const [title, setTitle] = useState("");
  const [automaticTitle, setAutomaticTitle] = useState(true);
  const [week, setWeek] = useState(fallbackCurrentReviewWeek);
  const [activeCategory, setActiveCategory] = useState<BuilderCategory>("notes");
  const [coverageFilter, setCoverageFilter] = useState<"all" | "covered" | "not-covered">("all");
  const [expandedSectionKeys, setExpandedSectionKeys] = useState<string[]>([]);
  const [expandedPacketSectionKeys, setExpandedPacketSectionKeys] = useState<string[]>([]);
  const [previewSizeMode, setPreviewSizeMode] = useState<PreviewSizeMode>("wide");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    registerProgramEdits("shiur-builder", selectedIds.length > 0);
    return () => registerProgramEdits("shiur-builder", false);
  }, [selectedIds, registerProgramEdits]);
  const desktopPreview = Platform.OS === "web" && width >= 980 && height >= 600;
  const canUseBuilder = profile?.role === "local_rabbi" || profile?.role === "global_admin";
  const managedChaburahId = profile?.role === "global_admin" ? selectedChaburahId : profile?.chaburahId;
  const managedChaburah = chaburos.find((chaburah) => chaburah.id === managedChaburahId);
  const askRavEnabled = managedChaburah?.askRavEnabled ?? true;
  const reviewWeeks = buildProgramWeeks(selectedProgramId, currentReviewWeek, Math.max(currentReviewWeek, week));
  const activeCategoryConfig = builderCategories.find((category) => category.key === activeCategory) ?? builderCategories[0];
  const chunkById = useMemo(() => new Map(chunks.map((chunk) => [chunk.id, chunk])), [chunks]);
  const selectedChunks = selectedIds.map((id) => chunkById.get(id)).filter((chunk): chunk is ContentChunk => Boolean(chunk));
  const selectedCategoryChunks = selectedChunks.filter((chunk) => chunk.sourceType === activeCategory);
  const categoryCounts = builderCategories.map((category) => ({
    ...category,
    available: chunks.filter((chunk) => chunk.sourceType === category.key).length,
    selected: selectedChunks.filter((chunk) => chunk.sourceType === category.key).length
  }));
  const previewChunk = previewChunkId ? chunkById.get(previewChunkId) : undefined;
  const packetPreviewChunk = packetPreviewChunkId ? chunkById.get(packetPreviewChunkId) : undefined;
  const coverageByChunkId = useMemo(() => {
    const coverageMap = new Map<string, ReviewPacketCoverage[]>();
    coverageRows.forEach((coverage) => {
      const rows = coverageMap.get(coverage.chunkId) ?? [];
      rows.push(coverage);
      coverageMap.set(coverage.chunkId, rows.sort((a, b) => a.week - b.week));
    });
    return coverageMap;
  }, [coverageRows]);
  const filteredChunks = chunks.filter((chunk) => {
    const matchesSource = chunk.sourceType === activeCategory;
    const hasCoverage = coverageByChunkId.has(chunk.id);
    const matchesCoverage =
      coverageFilter === "all" ||
      (coverageFilter === "covered" && hasCoverage) ||
      (coverageFilter === "not-covered" && !hasCoverage);
    return matchesSource && matchesCoverage;
  });
  const materialSections = groupChunksBySection(filteredChunks);
  const packetSections = groupSelectedChunksBySection(selectedCategoryChunks);
  const selectedCategoryIds = selectedCategoryChunks.map((chunk) => chunk.id);
  const previewSection = previewSectionKey ? materialSections.find((section) => section.key === previewSectionKey) : undefined;
  const previewNavigationChunks = previewChunkListIds
    ? previewChunkListIds.map((id) => chunkById.get(id)).filter((chunk): chunk is ContentChunk => Boolean(chunk))
    : materialSections.flatMap((section) => section.chunks);
  const previewChunkIndex = previewChunkId ? previewNavigationChunks.findIndex((chunk) => chunk.id === previewChunkId) : -1;
  const previousPreviewChunk = previewChunkIndex > 0 ? previewNavigationChunks[previewChunkIndex - 1] : undefined;
  const nextPreviewChunk =
    previewChunkIndex >= 0 && previewChunkIndex < previewNavigationChunks.length - 1 ? previewNavigationChunks[previewChunkIndex + 1] : undefined;
  const packetPreviewChunkIndex = packetPreviewChunkId ? selectedCategoryChunks.findIndex((chunk) => chunk.id === packetPreviewChunkId) : -1;
  const previousPacketPreviewChunk = packetPreviewChunkIndex > 0 ? selectedCategoryChunks[packetPreviewChunkIndex - 1] : undefined;
  const nextPacketPreviewChunk =
    packetPreviewChunkIndex >= 0 && packetPreviewChunkIndex < selectedCategoryChunks.length - 1 ? selectedCategoryChunks[packetPreviewChunkIndex + 1] : undefined;
  const modalPreviewChunks = previewingPacket
    ? selectedCategoryChunks
    : previewSection
      ? previewSection.chunks
      : packetPreviewChunk
        ? [packetPreviewChunk]
        : previewChunk
          ? [previewChunk]
          : [];
  const previewDimensions = getPreviewDimensions(previewSizeMode, width, height);
  const previewModalStyle =
    desktopPreview
      ? {
          height: previewDimensions.height,
          maxHeight: previewDimensions.height,
          maxWidth: previewDimensions.width,
          width: previewDimensions.width
        }
      : { height: Math.max(180, height - insets.top - insets.bottom - 16), maxHeight: height - insets.top - insets.bottom - 16 };
  const previewPageStyle = { flex: 1, maxHeight: undefined };
  const draftPackets = packets.filter((packet) => packet.status === "draft" && packet.week === week);
  const publishedPackets = packets.filter((packet) => packet.status === "published" && packet.week === week);
  const activeCategoryPublishedPacket = publishedPackets.find((packet) => packet.categories.includes(activeCategory));
  const canEditPacket = activePacketStatus === "draft" || editingPublishedPacket;
  const hasPublishedPacketChanges = Boolean(
    editingPublishedPacket &&
      publishedEditSnapshot &&
      (title.trim() !== publishedEditSnapshot.title ||
        week !== publishedEditSnapshot.week ||
        (activeCategory !== "source" && (chunkHeadingOptions[activeCategory] !== false) !== (publishedEditSnapshot.chunkHeadingOptions[activeCategory] !== false)) ||
        !sameStringArray(selectedCategoryIds, publishedEditSnapshot.chunkIds))
  );
  const suggestedChunks = links
    .filter((link) => selectedIds.includes(link.parentChunkId) && !selectedIds.includes(link.relatedChunkId))
    .map((link) => chunkById.get(link.relatedChunkId))
    .filter((chunk): chunk is ContentChunk => Boolean(chunk))
    .filter((chunk) => chunk.sourceType === activeCategory);
  const uniqueSuggestedChunks = Array.from(new Map(suggestedChunks.map((chunk) => [chunk.id, chunk])).values());

  useEffect(() => {
    setWeek((current) => (current === fallbackCurrentReviewWeek ? currentReviewWeek : current));
  }, [currentReviewWeek]);

  useEffect(() => {
    ++loadSequence.current;
    const context = `${managedChaburahId}/${selectedProgramId}/${programsReady}`;
    const contextChanged = previousBuilderContext.current !== context;
    previousBuilderContext.current = context;
    resetDraftState();
    if (contextChanged) setWeek(currentReviewWeek);
    setChunks([]);
    setMissingTranslations({ notes: 0, qa: 0 });
    setLinks([]);
    setPackets([]);
    setCoverageRows([]);
    setExpandedSectionKeys([]);
    if (languagePreference.ready) void loadBuilderData();
  }, [managedChaburahId, selectedProgramId, programsReady, contentLanguage, languagePreference.ready]);

  useEffect(() => {
    if (managedChaburah?.name && automaticTitle) {
      setTitle(defaultPacketTitle(managedChaburah.name, week, activeCategoryConfig.label, contentLanguage));
    }
  }, [activeCategoryConfig.label, managedChaburah?.name, automaticTitle, week, contentLanguage]);

  async function loadBuilderData() {
    const sequence = ++loadSequence.current;
    if (!managedChaburahId) return;
    setLoading(true);
    setMessage("");
    const [chunksResult, linksResult, packetsResult, coverageResult] = await Promise.all([
      programsReady
        ? supabase.from("content_chunks").select("*").eq("program_id", selectedProgramId).eq("is_selectable", true).order("sort_order")
        : supabase.from("content_chunks").select("*").eq("is_selectable", true).order("sort_order"),
      supabase.from("content_chunk_links").select("*"),
      supabase.from("review_packets").select("*").eq("chaburah_id", managedChaburahId).order("updated_at", { ascending: false }),
      supabase.from("review_packet_content_coverage").select("*").eq("chaburah_id", managedChaburahId)
    ]);
    if (sequence !== loadSequence.current) return;
    const firstError = [chunksResult.error, linksResult.error, packetsResult.error, coverageResult.error].find(Boolean);
    if (firstError) {
      setLoading(false);
      setMessage(formatSupabaseError(firstError));
      return;
    }

    const canonical = (chunksResult.data ?? []).map(mapContentChunk).filter((c) => belongsToProgram(c, selectedProgramId));
    let displayed: ContentChunk[];
    try { displayed = await loadMaterialLanguage(canonical, contentLanguage); }
    catch (error) { if (sequence === loadSequence.current) { setMessage(error instanceof Error ? error.message : "Unable to load material."); setLoading(false); } return; }
    if (sequence !== loadSequence.current) return;
    setChunks(displayed);
    const displayedIds = new Set(displayed.map(chunk => chunk.id));
    setMissingTranslations({ notes: canonical.filter(c => c.sourceType === "notes" && !displayedIds.has(c.id)).length,
      qa: canonical.filter(c => c.sourceType === "qa" && !displayedIds.has(c.id)).length });
    setLinks((linksResult.data ?? []).map(mapContentChunkLink));
    const programPacketRows = (packetsResult.data ?? []).filter((p) => (p.program_id ?? SUMMER_PROGRAM) === selectedProgramId && (p.language ?? "en") === contentLanguage);
    const ids = new Set(programPacketRows.map((p) => p.id));
    setCoverageRows((coverageResult.data ?? []).filter((c) => ids.has(c.packet_id)).map(mapCoverage));
    const packetRows = programPacketRows.map(mapPacket);
    const packetSummaries = await summarizePacketItems(packetRows.map((packet) => packet.id));
    if (sequence !== loadSequence.current) return;
    setPackets(
      packetRows.map((packet) => {
        const summary = packetSummaries.get(packet.id);
        return { ...packet, categories: summary?.categories ?? [], itemCount: summary?.itemCount ?? 0 };
      })
    );
    setLoading(false);
  }

  async function summarizePacketItems(packetIds: string[]) {
    const summaries = new Map<string, { categories: BuilderCategory[]; itemCount: number }>();
    if (packetIds.length === 0) return summaries;
    const { data } = await supabase.from("review_packet_items").select("packet_id, content_chunks(source_type)").in("packet_id", packetIds);
    (data ?? []).forEach((row: any) => {
      const current = summaries.get(row.packet_id) ?? { categories: [], itemCount: 0 };
      const sourceType = row.content_chunks?.source_type as ContentSourceType | undefined;
      current.itemCount += 1;
      if (isBuilderCategory(sourceType) && !current.categories.includes(sourceType)) {
        current.categories.push(sourceType);
      }
      summaries.set(row.packet_id, current);
    });
    return summaries;
  }

  async function chooseMaterialLanguage(language: MaterialLanguage) {
    if (language === contentLanguage || saving || loading || !languagePreference.ready || languagePreference.saving) return;
    if (selectedIds.length || editingPublishedPacket) {
      const text = "Switch material language? Unsaved selections will be cleared. Saved drafts and published packets keep their original language.";
      const confirmed = Platform.OS === "web" ? window.confirm(text) : await new Promise<boolean>(resolve => Alert.alert("Switch language?", text, [
        { text: "Cancel", style: "cancel", onPress: () => resolve(false) }, { text: "Switch", onPress: () => resolve(true) }
      ], { cancelable: true, onDismiss: () => resolve(false) }));
      if (!confirmed) return;
    }
    setContentLanguage(language);
  }

  function normalizePacketIds(ids: string[]) {
    return groupSelectedChunksBySection(ids.map((id) => chunkById.get(id)).filter((chunk): chunk is ContentChunk => Boolean(chunk))).flatMap(
      (section) => section.chunks.map((chunk) => chunk.id)
    );
  }

  function addChunk(chunkId: string) {
    setSelectedIds((current) => (current.includes(chunkId) ? current : normalizePacketIds([...current, chunkId])));
    const chunk = chunkById.get(chunkId);
    if (chunk) expandPacketSection(sectionKeyForChunk(chunk));
  }

  function addSection(sectionChunks: ContentChunk[]) {
    setSelectedIds((current) => {
      const next = [...current];
      sectionChunks.forEach((chunk) => {
        if (!next.includes(chunk.id)) next.push(chunk.id);
      });
      return normalizePacketIds(next);
    });
    const sectionKeys = new Set(sectionChunks.map(sectionKeyForChunk));
    sectionKeys.forEach(expandPacketSection);
  }

  function toggleSection(sectionKey: string) {
    setExpandedSectionKeys((current) =>
      current.includes(sectionKey) ? current.filter((key) => key !== sectionKey) : [...current, sectionKey]
    );
  }

  function expandPacketSection(sectionKey: string) {
    setExpandedPacketSectionKeys((current) => (current.includes(sectionKey) ? current : [...current, sectionKey]));
  }

  function togglePacketSection(sectionKey: string) {
    setExpandedPacketSectionKeys((current) =>
      current.includes(sectionKey) ? current.filter((key) => key !== sectionKey) : [...current, sectionKey]
    );
  }

  function toggleChunkPreview(chunkId: string) {
    setPacketPreviewChunkId(null);
    setPreviewChunkListIds(null);
    setPreviewSectionKey(null);
    setPreviewingPacket(false);
    setPreviewChunkId(chunkId);
    setPreviewSizeMode(chunkById.get(chunkId)?.sourceType === "source" ? "full" : "wide");
  }

  function previewSuggestedChunk(chunkId: string) {
    setPacketPreviewChunkId(null);
    setPreviewChunkListIds(uniqueSuggestedChunks.map((chunk) => chunk.id));
    setPreviewSectionKey(null);
    setPreviewingPacket(false);
    setPreviewChunkId(chunkId);
    setPreviewSizeMode(chunkById.get(chunkId)?.sourceType === "source" ? "full" : "wide");
  }

  function previewWholeSection(sectionKey: string) {
    setPacketPreviewChunkId(null);
    setPreviewChunkId(null);
    setPreviewChunkListIds(null);
    setPreviewingPacket(false);
    setPreviewSectionKey(sectionKey);
    setPreviewSizeMode(activeCategory === "source" ? "full" : "wide");
  }

  function previewPacketChunk(chunkId: string) {
    setPreviewChunkId(null);
    setPreviewChunkListIds(null);
    setPreviewSectionKey(null);
    setPreviewingPacket(false);
    setPacketPreviewChunkId(chunkId);
    setPreviewSizeMode(chunkById.get(chunkId)?.sourceType === "source" ? "full" : "wide");
  }

  function clearPreview() {
    setPreviewChunkId(null);
    setPreviewChunkListIds(null);
    setPreviewSectionKey(null);
    setPacketPreviewChunkId(null);
    setPreviewingPacket(false);
  }

  function resetPreviewWindow() {
    setPreviewSizeMode(activeCategory === "source" || modalPreviewChunks.some((chunk) => chunk.sourceType === "source") ? "full" : "wide");
  }

  async function printPreviewPacket() {
    const printError = await printPacket({
      language: contentLanguage,
      chunkHeadingOptions,
      chunks: selectedCategoryChunks,
      meta: `${selectedProgram.name} - ${managedChaburah?.name ?? "My Chaburah"} - Week ${week}`,
      title: buildPublishedCategoryTitle(title, activeCategoryConfig.label, contentLanguage)
    });
    if (printError) setMessage(printError);
  }

  function moveChunkPreview(direction: -1 | 1) {
    const targetChunk = direction === -1 ? previousPreviewChunk : nextPreviewChunk;
    if (targetChunk) setPreviewChunkId(targetChunk.id);
  }

  function removeChunk(chunkId: string) {
    setSelectedIds((current) => current.filter((id) => id !== chunkId));
  }

  function removePacketSection(sectionKey: string) {
    setSelectedIds((current) =>
      current.filter((id) => {
        const chunk = chunkById.get(id);
        return chunk ? sectionKeyForChunk(chunk) !== sectionKey : true;
      })
    );
  }

  function movePacketSection(sectionKey: string, direction: -1 | 1) {
    setSelectedIds((current) => {
      const sections = groupSelectedChunksBySection(
        current.map((id) => chunkById.get(id)).filter((chunk): chunk is ContentChunk => Boolean(chunk))
      );
      const index = sections.findIndex((section) => section.key === sectionKey);
      const nextIndex = index + direction;
      if (index < 0 || nextIndex < 0 || nextIndex >= sections.length) return current;
      const nextSections = [...sections];
      const [section] = nextSections.splice(index, 1);
      nextSections.splice(nextIndex, 0, section);
      return nextSections.flatMap((nextSection) => nextSection.chunks.map((chunk) => chunk.id));
    });
  }

  function movePacketChunk(chunkId: string, direction: -1 | 1) {
    setSelectedIds((current) => {
      const sections = groupSelectedChunksBySection(
        current.map((id) => chunkById.get(id)).filter((chunk): chunk is ContentChunk => Boolean(chunk))
      );
      const section = sections.find((candidate) => candidate.chunks.some((chunk) => chunk.id === chunkId));
      if (!section) return current;
      const chunkIndex = section.chunks.findIndex((chunk) => chunk.id === chunkId);
      const nextChunkIndex = chunkIndex + direction;
      if (chunkIndex < 0 || nextChunkIndex < 0 || nextChunkIndex >= section.chunks.length) return current;
      const nextSections = sections.map((candidate) => {
        if (candidate.key !== section.key) return candidate;
        const nextChunks = [...candidate.chunks];
        const [chunk] = nextChunks.splice(chunkIndex, 1);
        nextChunks.splice(nextChunkIndex, 0, chunk);
        return { ...candidate, chunks: nextChunks };
      });
      return nextSections.flatMap((nextSection) => nextSection.chunks.map((chunk) => chunk.id));
    });
  }

  function movePacketPreview(direction: -1 | 1) {
    const targetChunk = direction === -1 ? previousPacketPreviewChunk : nextPacketPreviewChunk;
    if (targetChunk) setPacketPreviewChunkId(targetChunk.id);
  }

  function removePreviewedPacketChunk() {
    if (!packetPreviewChunkId) return;
    const fallbackChunk = nextPacketPreviewChunk ?? previousPacketPreviewChunk;
    removeChunk(packetPreviewChunkId);
    setPacketPreviewChunkId(fallbackChunk?.id ?? null);
  }

  function startNewDraft() {
    if (selectedIds.length > 0 || title.trim().length > 0) {
      if (Platform.OS === "web" && typeof window !== "undefined") {
        const confirmed = window.confirm("Start a new draft? This will clear the current packet from the screen. Saved drafts will remain available.");
        if (!confirmed) return;
      } else {
        Alert.alert("Start New Draft?", "This will clear the current packet from the screen. Saved drafts will remain available.", [
          { text: "Cancel", style: "cancel" },
          {
            text: "Start New Draft",
            style: "destructive",
            onPress: () => resetDraftState()
          }
        ]);
        return;
      }
    }
    resetDraftState();
  }

  function resetDraftState() {
    setChunkHeadingOptions({});
    setActivePane("official");
    setActivePacketId(null);
    setActivePacketStatus("draft");
    setEditingPublishedPacket(false);
    setPublishedEditSnapshot(null);
    setSelectedIds([]);
    setExpandedPacketSectionKeys([]);
    clearPreview();
    setAutomaticTitle(true);
    setTitle(defaultPacketTitle(managedChaburah?.name ?? (contentLanguage === "he" ? "החבורה שלי" : "My Chaburah"), week, activeCategoryConfig.label, contentLanguage));
    setMessage("Started a new draft packet.");
  }

  async function loadPacket(packet: PacketListItem) {
    setLoading(true);
    setMessage("");
    const { loadedChunks, loadedIds, error } = await loadPacketChunks(packet.id);
    setLoading(false);
    if (error) {
      setMessage(error.message);
      return;
    }
    setActivePacketId(packet.id);
    setChunkHeadingOptions(packet.chunkHeadingOptions ?? {});
    setActivePacketStatus(packet.status);
    setEditingPublishedPacket(false);
    setPublishedEditSnapshot(null);
    setTitle(packet.title);
    setAutomaticTitle(false);
    setWeek(packet.week);
    setSelectedIds(loadedIds);
    setActivePane("packet");
    if (!loadedChunks.some((chunk) => chunk.sourceType === activeCategory)) {
      const firstCategoryChunk = loadedChunks.find((chunk) => isBuilderCategory(chunk.sourceType));
      if (isBuilderCategory(firstCategoryChunk?.sourceType)) {
        setActiveCategory(firstCategoryChunk.sourceType);
      }
    }
    const loadedSections = groupSelectedChunksBySection(loadedChunks);
    setExpandedPacketSectionKeys(loadedSections.map((section) => section.key));
    clearPreview();
    setMessage(packet.status === "draft" ? "Draft loaded." : "Published packet loaded for preview.");
  }

  async function loadPacketChunks(packetId: string) {
    const { data, error } = await supabase
      .from("review_packet_items")
      .select("chunk_id")
      .eq("packet_id", packetId)
      .order("sort_order");
    const loadedIds = (data ?? []).map((item) => item.chunk_id);
    const loadedChunks = loadedIds.map((id) => chunkById.get(id)).filter((chunk): chunk is ContentChunk => Boolean(chunk));
    if (!error && loadedChunks.length !== loadedIds.length) return { loadedChunks: [], loadedIds: [], error: { message: "Some packet material is unavailable in this language. The packet was not changed." } };
    return { loadedChunks, loadedIds, error };
  }

  async function editPublishedPacket(packet: PacketListItem) {
    setLoading(true);
    setMessage("");
    const { loadedChunks, loadedIds, error } = await loadPacketChunks(packet.id);
    setLoading(false);
    if (error) {
      setMessage(error.message);
      return;
    }
    setActivePacketId(packet.id);
    setChunkHeadingOptions(packet.chunkHeadingOptions ?? {});
    setActivePacketStatus("published");
    setEditingPublishedPacket(true);
    setActivePane("packet");
    setTitle(packet.title);
    setAutomaticTitle(false);
    setWeek(packet.week);
    setSelectedIds(loadedIds);
    const loadedSections = groupSelectedChunksBySection(loadedChunks);
    setExpandedPacketSectionKeys(loadedSections.map((section) => section.key));
    const firstCategoryChunk = loadedChunks.find((chunk) => isBuilderCategory(chunk.sourceType));
    const editCategory = isBuilderCategory(firstCategoryChunk?.sourceType) ? firstCategoryChunk.sourceType : activeCategory;
    if (isBuilderCategory(firstCategoryChunk?.sourceType)) {
      setActiveCategory(firstCategoryChunk.sourceType);
    }
    setPublishedEditSnapshot({
      chunkHeadingOptions: packet.chunkHeadingOptions ?? {},
      chunkIds: loadedChunks.filter((chunk) => chunk.sourceType === editCategory).map((chunk) => chunk.id),
      title: packet.title,
      week: packet.week
    });
    clearPreview();
    setMessage("Editing published packet. Updating will change the existing Files entry.");
  }

  async function deleteDraftPacket(packet: PacketListItem) {
    if (packet.status !== "draft") return;
    if (Platform.OS === "web" && typeof window !== "undefined") {
      const confirmed = window.confirm("Delete this draft packet? This cannot be undone.");
      if (!confirmed) return;
    } else {
      Alert.alert("Delete Draft?", "This cannot be undone.", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            void deleteConfirmedDraftPacket(packet);
          }
        }
      ]);
      return;
    }
    await deleteConfirmedDraftPacket(packet);
  }

  async function deletePublishedPacket(packet: PacketListItem) {
    if (packet.status !== "published") return;
    if (Platform.OS === "web" && typeof window !== "undefined") {
      const confirmed = window.confirm("Delete this published packet? This removes it from Files too. This cannot be undone.");
      if (!confirmed) return;
    } else {
      Alert.alert("Delete Published Packet?", "This removes it from Files too. This cannot be undone.", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            void deleteConfirmedPublishedPacket(packet);
          }
        }
      ]);
      return;
    }
    await deleteConfirmedPublishedPacket(packet);
  }

  async function deleteConfirmedPublishedPacket(packet: PacketListItem) {
    setSaving(true);
    setMessage("");
    const { error } = await supabase.rpc("delete_review_packet", { target_packet_id: packet.id });
    setSaving(false);
    if (error) {
      setMessage(error.message);
      return;
    }
    if (activePacketId === packet.id) {
      setActivePacketId(null);
      setActivePacketStatus("draft");
      setEditingPublishedPacket(false);
      setPublishedEditSnapshot(null);
      setSelectedIds([]);
      setExpandedPacketSectionKeys([]);
      clearPreview();
    }
    setMessage("Published packet deleted from Files.");
    await Promise.all([loadBuilderData(), refresh()]);
  }

  async function deleteConfirmedDraftPacket(packet: PacketListItem) {
    setSaving(true);
    setMessage("");
    const { error } = await supabase.from("review_packets").delete().eq("id", packet.id).eq("status", "draft");
    setSaving(false);
    if (error) {
      setMessage(error.message);
      return;
    }
    if (activePacketId === packet.id) {
      setActivePacketId(null);
      setActivePacketStatus("draft");
      setEditingPublishedPacket(false);
      setPublishedEditSnapshot(null);
      setSelectedIds([]);
      setExpandedPacketSectionKeys([]);
      clearPreview();
    }
    setMessage("Draft packet deleted.");
    await loadBuilderData();
  }

  async function saveDraft() {
    if (!profile?.id || !managedChaburahId) {
      setMessage("Choose or join a chaburah before saving a packet.");
      return null;
    }
    if (editingPublishedPacket) {
      return updatePublishedPacket();
    }
    if (activePacketStatus !== "draft") {
      setMessage("Published packets are locked. Start a new draft to make changes.");
      return null;
    }
    if (!title.trim()) {
      setMessage("Add a packet title.");
      return null;
    }
    if (selectedIds.length === 0) {
      setMessage("Add at least one official section before saving.");
      return null;
    }

    setSaving(true);
    setMessage("");
    const packetPayload = {
      language: contentLanguage,
      chunk_heading_options: chunkHeadingOptions,
      program_id: programsReady ? selectedProgramId : undefined,
      chaburah_id: managedChaburahId,
      title: title.trim(),
      week,
      siman: selectedChunks[0]?.workbookTitle ?? selectedProgram.topic,
      status: "draft" as const,
      created_by: profile.id
    };
    const packetResult = activePacketId
      ? await supabase.from("review_packets").update({ title: packetPayload.title, week: packetPayload.week, chunk_heading_options: chunkHeadingOptions }).eq("id", activePacketId).select("id").single()
      : await supabase.from("review_packets").insert(packetPayload).select("id").single();

    if (packetResult.error || !packetResult.data) {
      setSaving(false);
      setMessage(packetResult.error?.message ?? "Unable to save the packet.");
      return null;
    }

    const packetId = packetResult.data.id;
    const deleteResult = await supabase.from("review_packet_items").delete().eq("packet_id", packetId);
    if (deleteResult.error) {
      setSaving(false);
      setMessage(deleteResult.error.message);
      return null;
    }
    const insertResult = await supabase.from("review_packet_items").insert(
      selectedIds.map((chunkId, index) => ({
        packet_id: packetId,
        chunk_id: chunkId,
        sort_order: index + 1
      }))
    );
    setSaving(false);
    if (insertResult.error) {
      setMessage(insertResult.error.message);
      return null;
    }
    setActivePacketId(packetId);
    setActivePacketStatus("draft");
    await loadBuilderData();
    setMessage("Draft packet saved.");
    return packetId;
  }

  async function updatePublishedPacket() {
    if (!activePacketId) {
      setMessage("Choose a published packet to update.");
      return null;
    }
    if (!title.trim()) {
      setMessage("Add a packet title.");
      return null;
    }
    const categoryIds = selectedCategoryChunks.map((chunk) => chunk.id);
    if (categoryIds.length === 0) {
      setMessage(`Add at least one ${activeCategoryConfig.label} section before updating.`);
      return null;
    }
    if (!hasPublishedPacketChanges) {
      setMessage("No published changes to update.");
      return activePacketId;
    }
    setSaving(true);
    setMessage("");
    const publishedTitle = buildPublishedCategoryTitle(title.trim(), activeCategoryConfig.label, contentLanguage);
    const { data, error } = await supabase.rpc("update_published_review_packet_display", {
      new_chunk_heading_options: chunkHeadingOptions,
      target_packet_id: activePacketId,
      new_title: publishedTitle,
      new_week: week,
      chunk_ids: categoryIds
    });
    setSaving(false);
    if (error) {
      setMessage(error.message);
      return null;
    }
    if (data?.id) {
      await supabase.rpc("notify_learning_file", { target_file_id: data.id });
    }
    setTitle(publishedTitle);
    setPublishedEditSnapshot({ chunkIds: categoryIds, title: publishedTitle, week, chunkHeadingOptions });
    setMessage(`${activeCategoryConfig.label} packet updated in Files.`);
    await Promise.all([loadBuilderData(), refresh()]);
    return activePacketId;
  }

  async function publishPacket() {
    if (selectedCategoryChunks.length === 0) {
      setMessage(`Add at least one ${activeCategoryConfig.label} section before publishing.`);
      return;
    }
    if (editingPublishedPacket) {
      if (!hasPublishedPacketChanges) {
        setMessage("No published changes to update.");
        return;
      }
      const confirmed =
        Platform.OS === "web" && typeof window !== "undefined"
          ? window.confirm(`Update this published ${activeCategoryConfig.label} packet? The existing Files entry will change.`)
          : true;
      if (!confirmed) return;
      await updatePublishedPacket();
      return;
    }
    const packetId = await saveDraft();
    if (!packetId) return;
    if (Platform.OS === "web" && typeof window !== "undefined") {
      const confirmed = window.confirm(`Publish this ${activeCategoryConfig.label} packet to Files? Participants in this chaburah will be able to open it.`);
      if (!confirmed) return;
    } else {
      Alert.alert(`Publish ${activeCategoryConfig.label}?`, "Participants in this chaburah will be able to open this packet in Files.", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Publish",
          onPress: () => {
            void publishConfirmedCategoryPacket(packetId);
          }
        }
      ]);
      return;
    }
    await publishConfirmedCategoryPacket(packetId);
  }

  async function publishConfirmedCategoryPacket(sourceDraftId: string) {
    if (!profile?.id || !managedChaburahId) {
      setMessage("Choose or join a chaburah before publishing.");
      return;
    }
    const categoryIds = selectedCategoryChunks.map((chunk) => chunk.id);
    if (categoryIds.length === 0) {
      setMessage(`Add at least one ${activeCategoryConfig.label} section before publishing.`);
      return;
    }
    setSaving(true);
    setMessage("");
    const categoryTitle = buildPublishedCategoryTitle(title.trim(), activeCategoryConfig.label, contentLanguage);
    const packetResult = await supabase
      .from("review_packets")
      .insert({
        language: contentLanguage,
        program_id: programsReady ? selectedProgramId : undefined,
        chaburah_id: managedChaburahId,
        title: categoryTitle,
        chunk_heading_options: chunkHeadingOptions,
        week,
        siman: selectedCategoryChunks[0]?.workbookTitle ?? selectedProgram.topic,
        status: "draft" as const,
        created_by: profile.id
      })
      .select("id")
      .single();
    if (packetResult.error || !packetResult.data) {
      setSaving(false);
      setMessage(packetResult.error?.message ?? "Unable to create the publish packet.");
      return;
    }

    const publishPacketId = packetResult.data.id;
    const insertResult = await supabase.from("review_packet_items").insert(
      categoryIds.map((chunkId, index) => ({
        packet_id: publishPacketId,
        chunk_id: chunkId,
        sort_order: index + 1
      }))
    );
    if (insertResult.error) {
      setSaving(false);
      setMessage(insertResult.error.message);
      return;
    }

    const { data, error } = await supabase.rpc("publish_review_packet", { target_packet_id: publishPacketId });
    if (error) {
      setSaving(false);
      setMessage(error.message);
      return;
    }
    // Retire only the chunks successfully published, preserving the other draft categories.
    const cleanupResult = await supabase.from("review_packet_items").delete()
      .eq("packet_id", sourceDraftId).in("chunk_id", categoryIds);
    let cleanupError = cleanupResult.error;
    if (!cleanupError) {
      const remaining = await supabase.from("review_packet_items").select("id", { count: "exact", head: true })
        .eq("packet_id", sourceDraftId);
      cleanupError = remaining.error;
      if (!cleanupError && remaining.count === 0) {
        const deleted = await supabase.from("review_packets").delete().eq("id", sourceDraftId).eq("status", "draft");
        cleanupError = deleted.error;
        if (!cleanupError) setActivePacketId(null);
      }
    }
    setSelectedIds((current) => current.filter((id) => !categoryIds.includes(id)));
    clearPreview();
    if (data?.id) {
      await supabase.rpc("notify_learning_file", { target_file_id: data.id });
    }
    setSaving(false);
    setActivePacketStatus("draft");
    await Promise.all([loadBuilderData(), refresh()]);
    setMessage(cleanupError
      ? `${activeCategoryConfig.label} published to Files, but the saved draft could not be fully cleaned up: ${cleanupError.message}`
      : `${activeCategoryConfig.label} published to Files and removed from the draft. Other draft categories are unchanged.`);
  }

  const categoryControls = <View style={localStyles.categorySwitch} accessibilityRole="tablist">
    {categoryCounts.map((category) => <Pressable accessibilityRole="tab" accessibilityState={{ selected: activeCategory === category.key }}
      key={category.key} onPress={() => { setActiveCategory(category.key); clearPreview(); }}
      style={[localStyles.categoryButton, layout.compact && localStyles.compactCategoryButton, activeCategory === category.key && localStyles.categoryButtonActive]}>
      <Text style={[localStyles.categoryButtonText, layout.compact && { fontSize: 13, lineHeight: 18 }, activeCategory === category.key && localStyles.categoryButtonTextActive]}>{category.label}</Text>
      <Text style={[localStyles.categoryButtonMeta, activeCategory === category.key && localStyles.categoryButtonMetaActive]}>
        {layout.compact ? `${category.selected} / ${category.available}` : `${category.selected} selected / ${category.available} available`}
      </Text>
    </Pressable>)}
  </View>;
  const paneControls = <View style={localStyles.paneSwitch} accessibilityRole="tablist">
    {(["official", "packet"] as const).map((pane) => <Pressable key={pane} accessibilityRole="tab"
      accessibilityLabel={pane === "official" ? "Official Material" : "My Packet"}
      accessibilityState={{ selected: activePane === pane }} onPress={() => setActivePane(pane)}
      style={[localStyles.paneButton, activePane === pane && localStyles.paneButtonActive]}>
      <Ionicons name={pane === "official" ? "folder-open" : "documents"} size={19}
        color={activePane === pane ? "#FFFFFF" : "#3F6F9D"} />
      <Text style={[localStyles.paneButtonText, activePane === pane && { color: "#FFFFFF" }]}>
        {pane === "official" ? "Official Material" : `My Packet (${selectedCategoryChunks.length})`}
      </Text>
    </Pressable>)}
  </View>;

  if (!canUseBuilder) {
    return (
      <Screen title="Shiur Builder" eyebrow="Rabbi Hub">
        <Card>
          <SectionTitle>Rabbi Access Required</SectionTitle>
          <Text style={styles.muted}>Shiur Builder is available to rabbonim and global admins.</Text>
        </Card>
      </Screen>
    );
  }

  return (
    <Screen title="Shiur Builder" eyebrow="Rabbi Hub" onRefresh={loadBuilderData} refreshing={loading}
      toolbar={!expandedTools ? <View style={{ gap: 4 }}>
        <RabbiToolSwitcher active="shiur-builder" askRavEnabled={askRavEnabled} beisMidrashEnabled={canAccessBeisMidrash(profile, memberships)}
          onSelect={(tool) => tool === "beis-midrash" ? router.navigate("/(tabs)/beis-midrash") : router.navigate({ pathname: "/(tabs)/rabbi-hub", params: { tool } })} />
        {layout.compact && !layout.twoColumns ? <>{categoryControls}{paneControls}</> : null}
      </View> : undefined}
      programSelector={<ProgramSelector manage={!layout.compact} disabled={saving || loading} unsaved={selectedIds.length > 0} />}>
      {expandedTools ? <RabbiToolCards active="shiur-builder" askRavEnabled={askRavEnabled} beisMidrashEnabled={canAccessBeisMidrash(profile, memberships)}
        onSelect={(tool) => tool === "beis-midrash" ? router.navigate("/(tabs)/beis-midrash") : router.navigate({ pathname: "/(tabs)/rabbi-hub", params: { tool } })} /> : null}
      <StatusBanner message={message} tone={message.toLowerCase().includes("error") || message.toLowerCase().includes("unable") ? "error" : "info"} />
      <StatusBanner message={languagePreference.message} tone={languagePreference.message.startsWith("Unable") ? "error" : "info"} />

      <Card>
        <Row>
          <View style={{ flex: 1, minWidth: 0 }}>
            <SectionTitle>Shiur Builder</SectionTitle>
            {!layout.compact ? <Text style={styles.muted}>
              Use official SCP notes and Q&A to prepare for shiur, track the sections covered, and publish a polished after-shiur review packet for your chaburah.
            </Text> : null}
          </View>
          <Pill label={`Week ${week}`} tone="primary" />
          <Pill label={materialLanguageName(contentLanguage)} />
        </Row>
        <MetaText>{managedChaburah?.name ?? "Current Chaburah"}{!layout.compact ? " - official text is controlled and cannot be edited in this version." : ""}</MetaText>
        <View style={localStyles.weekRow}>
          <MetaText>Material Language</MetaText>
          <FilterChip label="English" selected={contentLanguage === "en"} onPress={() => { void chooseMaterialLanguage("en"); }} />
          <FilterChip label="עברית" selected={contentLanguage === "he"} onPress={() => { void chooseMaterialLanguage("he"); }} />
          {languagePreference.ready && contentLanguage !== languagePreference.defaultLanguage ? (
            <Button
              label={languagePreference.saving ? "Saving Default..." : `Make ${materialLanguageName(contentLanguage)} Default`}
              variant="secondary"
              disabled={saving || loading || languagePreference.saving}
              onPress={() => { void languagePreference.makeDefault(); }}
            />
          ) : null}
        </View>
        {contentLanguage === "he" && missingTranslations.notes + missingTranslations.qa > 0 ? <MetaText>Hebrew translations are unavailable for {missingTranslations.notes} Notes chunks and {missingTranslations.qa} Q&A chunks. English is not substituted.</MetaText> : null}
        <View style={localStyles.weekRow}>
          {reviewWeeks.map((reviewWeek) => (
            <FilterChip key={reviewWeek} label={`Week ${reviewWeek}`} onPress={() => setWeek(reviewWeek)} selected={week === reviewWeek} />
          ))}
        </View>
        <Row>
          <MetaText>Current week is Week {currentReviewWeek}.</MetaText>
          {selectedProgramId === WINTER_PROGRAM ? <PaceReference /> : null}
        </Row>
      </Card>

      <Card>
        <Row>
          <View style={{ flex: 1, minWidth: 0 }}>
            <SectionTitle>Existing Packets</SectionTitle>
            {!layout.compact ? <Text style={styles.muted}>Load a draft or view a published packet before building.</Text> : null}
          </View>
          {!layout.compact ? <><Pill label={`${draftPackets.length} drafts`} tone={draftPackets.length ? "accent" : "neutral"} />
            <Pill label={`${publishedPackets.length} published`} tone={publishedPackets.length ? "success" : "neutral"} /></> : null}
          {layout.compact ? <BuilderIconButton label={showSavedPackets ? "Hide existing packets" : "Show existing packets"}
            icon={showSavedPackets ? "chevron-up" : "chevron-down"} onPress={() => setShowSavedPackets(!showSavedPackets)} /> : null}
        </Row>
        {layout.compact ? <View style={localStyles.weekRow}>
          <Pill label={`${draftPackets.length} drafts`} tone={draftPackets.length ? "accent" : "neutral"} />
          <Pill label={`${publishedPackets.length} published`} tone={publishedPackets.length ? "success" : "neutral"} />
        </View> : null}
        {!layout.compact || showSavedPackets ? <View style={localStyles.existingPacketBands}>
          <PacketGroup
            chaburahName={managedChaburah?.name}
            onDeleteDraft={deleteDraftPacket}
            title="Drafts"
            packets={draftPackets}
            onLoad={loadPacket}
            compact
          />
          <PacketGroup
            chaburahName={managedChaburah?.name}
            onDeletePublished={deletePublishedPacket}
            onEditPublished={editPublishedPacket}
            title="Published"
            packets={publishedPackets}
            onLoad={loadPacket}
            compact
          />
        </View> : null}
      </Card>

      {layout.twoColumns ? categoryControls : null}

      <View style={[localStyles.workspace, !layout.twoColumns && { flexDirection: "column" }]}>
        <View testID="builder-official-pane" style={[localStyles.sourceColumn, !layout.twoColumns && activePane !== "official" && { display: "none" }]}>
          <Card>
            <SectionTitle>Official SCP {activeCategoryConfig.label}</SectionTitle>
            {!layout.compact ? <Text style={styles.muted}>Open a folder to choose smaller chunks, or add/view the whole section at once.</Text> : null}
            <View style={localStyles.weekRow}>
              <FilterChip label="All Coverage" onPress={() => setCoverageFilter("all")} selected={coverageFilter === "all"} />
              <FilterChip label="Covered" onPress={() => setCoverageFilter("covered")} selected={coverageFilter === "covered"} />
              <FilterChip label="Not Covered" onPress={() => setCoverageFilter("not-covered")} selected={coverageFilter === "not-covered"} />
            </View>
            <MetaText>Covered means already published to Files. Draft packets are not counted.</MetaText>
            <ScrollView nestedScrollEnabled contentContainerStyle={{ gap: 8 }} style={[localStyles.columnScroll, layout.compact && { maxHeight: layout.columnHeight }]}>
              {materialSections.length === 0 ? (
                <Text style={styles.muted}>No official material matches these filters.</Text>
              ) : null}
              {materialSections.map((section) => {
                const expanded = expandedSectionKeys.includes(section.key);
                const addedCount = section.chunks.filter((chunk) => selectedIds.includes(chunk.id)).length;
                const coveredCount = section.chunks.filter((chunk) => coverageByChunkId.has(chunk.id)).length;
                return (
                  <View key={section.key} style={localStyles.folderShell}>
                    <View style={[localStyles.folderRow, layout.compact && localStyles.stackedFileRow]}>
                    <Pressable accessibilityRole="button" accessibilityLabel={`${expanded ? "Collapse" : "Expand"} ${section.title}`}
                      accessibilityState={{ expanded }} onPress={() => toggleSection(section.key)} style={[localStyles.folderHeading, contentLanguage === "he" && { flexDirection: "row-reverse" }]}>
                      <Ionicons name={expanded ? "chevron-down" : contentLanguage === "he" ? "chevron-back" : "chevron-forward"} color={theme.colors.muted} size={18} />
                      <Ionicons name={expanded ? "folder-open-outline" : "folder-outline"} color={theme.colors.accent} size={23} />
                      <View style={localStyles.folderText}>
                        <Text style={[localStyles.folderTitle, contentLanguage === "he" && { textAlign: "right", writingDirection: "rtl" }]}>{section.title}</Text>
                        <MetaText>
                          {section.sourceLabel} - {section.chunks.length} chunk{section.chunks.length === 1 ? "" : "s"} - {addedCount} added - {coveredCount} covered
                        </MetaText>
                      </View>
                    </Pressable>
                      <View style={localStyles.folderActions}>
                        <Button label="View" onPress={() => previewWholeSection(section.key)} variant="ghost" />
                        <Button
                          label={addedCount === section.chunks.length ? "Added" : "Add Section ->"}
                          onPress={() => addSection(section.chunks)}
                          disabled={addedCount === section.chunks.length}
                          variant="secondary"
                        />
                      </View>
                    </View>
                    {expanded ? (
                      <View style={localStyles.folderChildren}>
                        {section.chunks.map((chunk) => (
                          <View key={chunk.id} style={[localStyles.fileRow, layout.compact && localStyles.stackedFileRow, selectedIds.includes(chunk.id) && localStyles.selectedFileRow]}>
                            <View style={localStyles.fileMain}>
                            <View style={localStyles.treeLine} />
                            <Ionicons name="document-text-outline" color={theme.colors.muted} size={19} />
                            <View style={localStyles.fileText}>
                              <Text style={[localStyles.fileTitle, materialTextStyle(chunk.language)]}>{chunk.chunkTitle}</Text>
                              {chunk.language === "he" ? <><MetaText>{chunkDisplayCode(chunk.chunkCode)}</MetaText>
                                {chunk.chunkSummary ? <Text style={[styles.muted, materialTextStyle(chunk.language)]}>{chunk.chunkSummary}</Text> : null}</>
                                : <MetaText>{chunkDisplayCode(chunk.chunkCode)}{chunk.chunkSummary ? ` - ${chunk.chunkSummary}` : ""}</MetaText>}
                              <CoverageLine coverage={coverageByChunkId.get(chunk.id) ?? []} />
                            </View>
                            </View>
                            <View style={localStyles.fileActions}>
                              <Button label={previewChunkId === chunk.id ? "Viewing" : "View"} onPress={() => toggleChunkPreview(chunk.id)} variant="ghost" />
                              <Button
                                label={selectedIds.includes(chunk.id) ? "Added" : "Add ->"}
                                onPress={() => addChunk(chunk.id)}
                                disabled={selectedIds.includes(chunk.id)}
                                variant="secondary"
                              />
                            </View>
                          </View>
                        ))}
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </ScrollView>
          </Card>
        </View>

        <View testID="builder-packet-pane" style={[localStyles.packetColumn, !layout.twoColumns && activePane !== "packet" && { display: "none" }]}>
          <Card>
            <View style={layout.compact ? localStyles.compactPacketHeading : { gap: 10 }}>
            <View style={{ flex: 1, minWidth: 0 }}><SectionTitle>{activeCategoryConfig.packetLabel}</SectionTitle></View>
            <View style={[localStyles.packetTopAction, layout.compact && { minWidth: 0 }]}>
              <Button label="New Draft" onPress={startNewDraft} variant="secondary" />
            </View>
            </View>
            {!layout.compact ? <Text style={styles.muted}>Selected {activeCategoryConfig.label.toLowerCase()} sections. Move items up/down to control packet order.</Text> : null}
            <View style={localStyles.titleRow}>
              <Text style={localStyles.titleLabel}>Title:</Text>
              <View style={{ flex: 1, minWidth: 0 }}>
                <FormInput onChangeText={value => { setAutomaticTitle(false); setTitle(value); }} placeholder="Packet title" value={title}
                  textDirection={contentLanguage === "he" ? "rtl" : "ltr"} />
              </View>
            </View>
            {!layout.compact ? <Text style={styles.muted}>The official packet text below is controlled and cannot be edited here.</Text> : null}
            <ScrollView nestedScrollEnabled contentContainerStyle={{ gap: 8 }} style={[localStyles.packetScroll, layout.compact && { maxHeight: layout.columnHeight }]}>
              {packetSections.length === 0 ? <Text style={styles.muted}>Add official {activeCategoryConfig.label.toLowerCase()} sections to begin this part of the draft packet.</Text> : null}
              {packetSections.map((section, sectionIndex) => {
                const expanded = expandedPacketSectionKeys.includes(section.key);
                return (
                  <View key={section.key} style={localStyles.folderShell}>
                    <View style={localStyles.packetFolderBody}>
                      <Pressable accessibilityRole="button" onPress={() => togglePacketSection(section.key)} style={localStyles.packetFolderHeader}>
                        <Ionicons name={expanded ? "chevron-down" : "chevron-forward"} color={theme.colors.muted} size={18} />
                        <Ionicons name={expanded ? "folder-open-outline" : "folder-outline"} color={theme.colors.accent} size={23} />
                        <View style={localStyles.folderText}>
                          <Text style={[localStyles.folderTitle, contentLanguage === "he" && { textAlign: "right", writingDirection: "rtl" }]}>{section.title}</Text>
                          <MetaText>
                            {section.sourceLabel} - {section.chunks.length} item{section.chunks.length === 1 ? "" : "s"}
                          </MetaText>
                        </View>
                      </Pressable>
                      <View style={localStyles.packetFolderActions}>
                        <BuilderIconButton
                          label="Move section up" icon="arrow-up"
                          onPress={() => movePacketSection(section.key, -1)}
                          disabled={sectionIndex === 0 || !canEditPacket}
                        />
                        <BuilderIconButton
                          label="Move section down" icon="arrow-down"
                          onPress={() => movePacketSection(section.key, 1)}
                          disabled={sectionIndex === packetSections.length - 1 || !canEditPacket}
                        />
                        {layout.compact ? <BuilderIconButton label="Remove section" icon="trash-outline"
                          onPress={() => removePacketSection(section.key)} disabled={!canEditPacket} /> : <Button
                          label="Remove Section"
                          onPress={() => removePacketSection(section.key)}
                          disabled={!canEditPacket}
                          variant="ghost"
                        />}
                      </View>
                    </View>
                    {expanded ? (
                      <View style={localStyles.folderChildren}>
                        {section.chunks.map((chunk, chunkIndex) => (
                          <View key={chunk.id} style={localStyles.packetFileRow}>
                            <View style={localStyles.packetFileMain}>
                              <View style={localStyles.treeLine} />
                              <Ionicons name="document-text-outline" color={theme.colors.muted} size={19} />
                              <View style={localStyles.fileText}>
                                <Text style={[localStyles.fileTitle, materialTextStyle(chunk.language)]} numberOfLines={2}>{chunk.chunkTitle}</Text>
                                <MetaText>{chunkDisplayCode(chunk.chunkCode)}</MetaText>
                              </View>
                            </View>
                            <View style={localStyles.packetFileOrderActions}>
                              <Button label={packetPreviewChunkId === chunk.id ? "Viewing" : "View"} onPress={() => previewPacketChunk(chunk.id)} variant="ghost" />
                              <BuilderIconButton
                                label="Move item up" icon="arrow-up"
                                onPress={() => movePacketChunk(chunk.id, -1)}
                                disabled={chunkIndex === 0 || !canEditPacket}
                              />
                              <BuilderIconButton
                                label="Move item down" icon="arrow-down"
                                onPress={() => movePacketChunk(chunk.id, 1)}
                                disabled={chunkIndex === section.chunks.length - 1 || !canEditPacket}
                              />
                              <BuilderIconButton label="Remove item" icon="trash-outline" onPress={() => removeChunk(chunk.id)} disabled={!canEditPacket} />
                            </View>
                          </View>
                        ))}
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </ScrollView>
            {uniqueSuggestedChunks.length > 0 && canEditPacket ? (
              <View style={localStyles.suggestionBox}>
                <Row>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <MetaText>Suggested {activeCategoryConfig.label}</MetaText>
                  </View>
                  <Button
                    label={`Add All Suggested (${uniqueSuggestedChunks.length})`}
                    onPress={() => addSection(uniqueSuggestedChunks)}
                    variant="secondary"
                  />
                </Row>
                {uniqueSuggestedChunks.map((chunk) => (
                  <Row key={chunk.id}>
                    <Text style={[styles.body, { flex: 1 }]} numberOfLines={2}>
                      {chunkDisplayCode(chunk.chunkCode)}: {chunk.chunkTitle}
                    </Text>
                    <Pill label={categoryLabel(chunk.sourceType as BuilderCategory)} tone={chunk.sourceType === "source" ? "primary" : "success"} />
                    <Button label={previewChunkId === chunk.id ? "Viewing" : "View"} onPress={() => previewSuggestedChunk(chunk.id)} variant="ghost" />
                    <Button label="Add" onPress={() => addChunk(chunk.id)} variant="secondary" />
                  </Row>
                ))}
              </View>
            ) : null}
            <View style={localStyles.publishActions}>
              {activeCategory !== "source" ? <Pressable accessibilityRole="checkbox"
                accessibilityLabel="Include chunk titles and summaries"
                aria-checked={chunkHeadingOptions[activeCategory] !== false}
                accessibilityState={{ checked: chunkHeadingOptions[activeCategory] !== false, disabled: !canEditPacket || saving }}
                disabled={!canEditPacket || saving}
                onPress={() => setChunkHeadingOptions((current) => ({ ...current, [activeCategory]: current[activeCategory] === false }))}
                style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 }}>
                <Ionicons name={chunkHeadingOptions[activeCategory] !== false ? "checkbox" : "square-outline"} size={22} color={theme.colors.primary} />
                <Text style={{ flexShrink: 1 }}>Include chunk titles and summaries</Text>
              </Pressable> : null}
              {activeCategoryPublishedPacket ? (
                <View style={localStyles.publishedNotice}>
                  <Pill
                    label={`${activeCategoryConfig.label} already published${formatPacketDate(activeCategoryPublishedPacket.publishedAt ?? activeCategoryPublishedPacket.updatedAt) ? ` ${formatPacketDate(activeCategoryPublishedPacket.publishedAt ?? activeCategoryPublishedPacket.updatedAt)}` : ""}`}
                    tone="success"
                  />
                  <MetaText>{editingPublishedPacket ? "Updating will change this existing Files entry." : "Publishing again will create a new Files entry for this category."}</MetaText>
                </View>
              ) : null}
              <View style={localStyles.savePublishActions}>
                <View style={localStyles.packetActionButton}>
                  <Button
                    fullWidth
                    icon="eye-outline"
                    label={`Preview ${activeCategoryConfig.label}`}
                    onPress={() => {
                      setPreviewChunkId(null);
                      setPreviewChunkListIds(null);
                      setPreviewSectionKey(null);
                      setPacketPreviewChunkId(null);
                      setPreviewSizeMode(activeCategory === "source" ? "full" : "wide");
                      setPreviewingPacket(true);
                    }}
                    disabled={selectedCategoryChunks.length === 0}
                    variant="secondary"
                  />
                </View>
                {!editingPublishedPacket ? (
                  <View style={localStyles.packetActionButton}>
                    <Button
                      fullWidth
                      icon="bookmark-outline"
                      label={saving ? "Saving..." : "Save Draft"}
                      onPress={saveDraft}
                      disabled={saving || !canEditPacket || selectedIds.length === 0}
                      variant="secondary"
                    />
                  </View>
                ) : null}
              </View>
              <Button
                fullWidth
                icon="cloud-upload-outline"
                label={saving ? "Publishing..." : editingPublishedPacket ? `Update Published ${activeCategoryConfig.label}` : `Publish ${activeCategoryConfig.label}`}
                onPress={publishPacket}
                disabled={saving || !canEditPacket || selectedCategoryChunks.length === 0 || (editingPublishedPacket && !hasPublishedPacketChanges)}
                variant="primary"
              />
            </View>
          </Card>
        </View>

      </View>

      {!layout.compact ? <Card>
        <Row>
          <View style={{ flex: 1, minWidth: 220 }}>
            <SectionTitle>{activeCategoryConfig.label} Preview</SectionTitle>
            <Text style={styles.muted}>A document-style view of this part of the packet.</Text>
          </View>
          {selectedCategoryChunks.length > 0 ? (
            <Pill label={`${selectedCategoryChunks.length} section${selectedCategoryChunks.length === 1 ? "" : "s"}`} />
          ) : null}
        </Row>
        {selectedCategoryChunks.length === 0 ? <Text style={styles.muted}>Select {activeCategoryConfig.label.toLowerCase()} sections to preview this packet.</Text> : null}
        {selectedCategoryChunks.length > 0 ? (
          <View style={localStyles.documentPreviewShell}>
            <View style={localStyles.documentPage}>
              <PacketDocumentHeader language={contentLanguage} title={buildPublishedCategoryTitle(title, activeCategoryConfig.label, contentLanguage)}
                meta={`${managedChaburah?.name ?? "My Chaburah"} - Week ${week}`} />
              {selectedCategoryChunks.map((chunk, index) => (
                <DocumentChunk key={chunk.id} chunk={chunk} coverage={coverageByChunkId.get(chunk.id) ?? []} index={index} showCoverageState showHeading={includesChunkHeading(chunk, chunkHeadingOptions)} />
              ))}
            </View>
          </View>
        ) : null}
      </Card> : null}

      <Modal
        animationType="fade"
        transparent
        visible={Boolean(previewChunk || previewSection || packetPreviewChunk || previewingPacket)}
        onRequestClose={clearPreview}
      >
        <Pressable
          style={[localStyles.previewBackdrop, !desktopPreview && { paddingHorizontal: Math.max(8, insets.left, insets.right), paddingVertical: Math.max(8, insets.top, insets.bottom) }]}
          onPress={clearPreview}
        >
          <Pressable style={[localStyles.previewModal, !desktopPreview && { padding: 10, gap: 8 }, previewModalStyle]}>
            {previewChunk || previewSection || packetPreviewChunk || previewingPacket ? (
              <>
                <View style={localStyles.previewTitleBar}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <MetaText>
                      {previewingPacket
                        ? `Week ${week} ${activeCategoryConfig.label}`
                        : previewSection
                          ? previewSection.sourceLabel
                          : packetPreviewChunk
                            ? activeCategoryConfig.packetLabel
                            : `${previewChunk ? chunkDisplayCode(previewChunk.chunkCode) : ""} - ${previewChunk?.sectionTitle}`}
                    </MetaText>
                    <Text style={[localStyles.modalTitle, !desktopPreview && { fontSize: 18, lineHeight: 24 }, materialTextStyle(contentLanguage)]}>
                      {previewingPacket
                        ? buildPublishedCategoryTitle(title, activeCategoryConfig.label, contentLanguage)
                        : previewSection
                          ? previewSection.title
                          : packetPreviewChunk
                            ? packetPreviewChunk.chunkTitle
                            : previewChunk?.chunkTitle}
                    </Text>
                  </View>
                  <View style={localStyles.previewTitleActions}>
                    {previewingPacket && Platform.OS === "web" ? <Button label="Print" onPress={printPreviewPacket} variant="primary" /> : null}
                    <Button label="Close" onPress={clearPreview} variant="secondary" />
                  </View>
                </View>
                {desktopPreview ? (
                  <View style={localStyles.previewSizeControls}>
                    <MetaText>Preview size</MetaText>
                    <View style={localStyles.previewTitleActions}>
                      <Button label="Compact" onPress={() => setPreviewSizeMode("compact")} variant={previewSizeMode === "compact" ? "primary" : "ghost"} />
                      <Button label="Wide" onPress={() => setPreviewSizeMode("wide")} variant={previewSizeMode === "wide" ? "primary" : "ghost"} />
                      <Button label="Full" onPress={() => setPreviewSizeMode("full")} variant={previewSizeMode === "full" ? "primary" : "ghost"} />
                      <Button label="Reset" onPress={resetPreviewWindow} variant="secondary" />
                    </View>
                  </View>
                ) : null}
                <ScrollView contentContainerStyle={[localStyles.previewPageContent, !desktopPreview && { padding: 6 }]} style={[localStyles.previewPage, previewPageStyle]}>
                  <View style={[localStyles.modalDocumentPage, !desktopPreview && { padding: 12 }]}>
                    {previewingPacket ? (
                      <PacketDocumentHeader language={contentLanguage} title={buildPublishedCategoryTitle(title, activeCategoryConfig.label, contentLanguage)}
                        meta={`${managedChaburah?.name ?? "My Chaburah"} - Week ${week}`} />
                    ) : null}
                    {modalPreviewChunks.map((chunk, index) => (
                      <DocumentChunk
                        key={chunk.id}
                        chunk={chunk}
                        coverage={coverageByChunkId.get(chunk.id) ?? []}
                        index={index}
                        showCoverageState
                        showNumber={previewingPacket}
                        showHeading={!(previewingPacket || packetPreviewChunk) || includesChunkHeading(chunk, chunkHeadingOptions)}
                      />
                    ))}
                  </View>
                </ScrollView>
                <View style={localStyles.previewFooter}>
                {!previewingPacket ? (
                  <Row style={{ flexShrink: 1, maxWidth: "100%" }}>
                    {previewSection ? (
                      <Button
                        label={previewSection.chunks.every((chunk) => selectedIds.includes(chunk.id)) ? "Section Added" : "Add Section to Packet ->"}
                        onPress={() => addSection(previewSection.chunks)}
                        disabled={previewSection.chunks.every((chunk) => selectedIds.includes(chunk.id))}
                      />
                    ) : previewChunk ? (
                      <>
                        <Button
                          label={selectedIds.includes(previewChunk.id) ? "Already Added" : "Add to Packet"}
                          onPress={() => addChunk(previewChunk.id)}
                          disabled={selectedIds.includes(previewChunk.id)}
                        />
                        <Button
                          label="Previous"
                          onPress={() => moveChunkPreview(-1)}
                          disabled={!previousPreviewChunk}
                          variant={previousPreviewChunk ? "primary" : "secondary"}
                        />
                        <Button label="Next" onPress={() => moveChunkPreview(1)} disabled={!nextPreviewChunk} variant={nextPreviewChunk ? "primary" : "secondary"} />
                      </>
                    ) : packetPreviewChunk ? (
                      <>
                        <Button label="Remove from Packet" onPress={removePreviewedPacketChunk} disabled={!canEditPacket} variant="secondary" />
                        <Button
                          label="Previous"
                          onPress={() => movePacketPreview(-1)}
                          disabled={!previousPacketPreviewChunk}
                          variant={previousPacketPreviewChunk ? "primary" : "secondary"}
                        />
                        <Button
                          label="Next"
                          onPress={() => movePacketPreview(1)}
                          disabled={!nextPacketPreviewChunk}
                          variant={nextPacketPreviewChunk ? "primary" : "secondary"}
                        />
                      </>
                    ) : null}
                  </Row>
                ) : null}
                <View style={{ marginLeft: "auto", maxWidth: "100%" }}>
                <NoteMaterialMenu key={modalPreviewChunks.map(chunk => chunk.id).join(":")} notes={modalPreviewChunks}
                  chunks={chunkById} links={links}
                  renderMaterial={chunk => <DocumentChunk chunk={chunk} index={0} showNumber={false} showHeading={false} />} />
                </View>
                </View>
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>
    </Screen>
  );
}

function BuilderIconButton({ label, icon, onPress, disabled = false }: {
  label: string; icon: keyof typeof Ionicons.glyphMap; onPress: () => void; disabled?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
    {...(Platform.OS === "web" ? { title: label } : {})}
    onPress={onPress} style={({ pressed }) => [localStyles.iconButton, pressed && { backgroundColor: "#E4EDFB" }, disabled && { opacity: 0.35 }]}>
    <Ionicons name={icon} size={20} color={icon === "trash-outline" ? theme.colors.danger : "#365C91"} />
  </Pressable>;
}

function DocumentChunk({
  chunk,
  coverage = [],
  index,
  showCoverageState = false,
  showNumber = true,
  showHeading = true
}: {
  chunk: ContentChunk;
  coverage?: ReviewPacketCoverage[];
  index: number;
  showCoverageState?: boolean;
  showNumber?: boolean;
  showHeading?: boolean;
}) {
  const blocks = buildDocumentBlocks(chunk);
  const isQa = chunk.sourceType === "qa" || /^95-Q\d+/i.test(chunk.chunkCode);

  return (
    <View style={[localStyles.documentChunk, index === 0 && localStyles.documentChunkFirst]}>
      <MetaText>{showNumber ? `${index + 1}. ` : ""}{chunkDisplayCode(chunk.chunkCode)}</MetaText>
      {showHeading ? <Text style={[isQa ? localStyles.documentQaTitle : localStyles.documentSectionTitle, materialTextStyle(chunk.language)]}>{chunk.chunkTitle}</Text> : null}
      {showCoverageState ? <CoverageLine coverage={coverage} showEmpty /> : null}
      {chunk.contentDocument ? <ImportDocument language={chunk.language} blocks={chunk.contentDocument.blocks} footnotes={chunk.contentDocument.footnotes} compactSources={chunk.sourceType === "source"} /> : blocks.map((block, blockIndex) => {
        if (block.kind === "question") {
          return (
            <View key={`${chunk.id}-${blockIndex}`} style={localStyles.documentQuestionBlock}>
              <Text style={localStyles.documentQuestionLabel}>{block.label}</Text>
              <Text style={localStyles.documentQuestionText}>{block.text}</Text>
            </View>
          );
        }
        if (block.kind === "answer") {
          return (
            <View key={`${chunk.id}-${blockIndex}`} style={localStyles.documentAnswerBlock}>
              <Text style={localStyles.documentAnswerLabel}>{block.label}</Text>
              <Text style={localStyles.documentAnswerText}>{block.text}</Text>
            </View>
          );
        }
        if (block.kind === "numbered" || block.kind === "bullet") {
          return (
            <View key={`${chunk.id}-${blockIndex}`} style={[localStyles.documentListRow, block.level > 0 && localStyles.documentNestedListRow]}>
              <Text style={block.kind === "numbered" ? localStyles.documentNumberMarker : localStyles.documentBulletMarker}>{block.marker}</Text>
              <View style={localStyles.documentListContent}>
                {block.lead ? <Text style={localStyles.documentListLead}>{block.lead}</Text> : null}
                <Text style={localStyles.documentListText}>{block.text}</Text>
              </View>
            </View>
          );
        }
        if (block.kind === "table") {
          return <DocumentTable key={`${chunk.id}-${blockIndex}`} rows={block.rows} />;
        }
        if (block.kind === "footnotes") {
          return <DocumentFootnotes key={`${chunk.id}-${blockIndex}`} notes={block.notes} />;
        }
        if (block.kind === "image") {
          if (chunk.sourceType === "source" && Platform.OS === "web") return <ImportDocument key={`${chunk.id}-${blockIndex}`} compactSources blocks={[{ kind: "image", paragraph: blockIndex, uri: block.uri, alt: block.alt }]} />;
          return <DocumentImage key={`${chunk.id}-${blockIndex}`} alt={block.alt} uri={block.uri} />;
        }
        return (
          <Text key={`${chunk.id}-${blockIndex}`} style={localStyles.documentParagraph}>
            {block.text}
          </Text>
        );
      })}
    </View>
  );
}

type DocumentBlock =
  | { kind: "answer" | "question"; label: string; text: string }
  | { kind: "bullet" | "numbered"; lead?: string; level: number; marker: string; text: string }
  | { kind: "footnotes"; notes: { label: string; text: string }[] }
  | { alt: string; kind: "image"; uri: string }
  | { kind: "paragraph"; text: string }
  | { kind: "table"; rows: string[][] };

function buildDocumentBlocks(chunk: ContentChunk): DocumentBlock[] {
  const paragraphs = chunk.contentMarkdown
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.replace(/\r/g, "").trimEnd())
    .filter((paragraph) => paragraph.trim().length > 0);
  let autoNumber = 0;

  return paragraphs.map((paragraph, index) => {
    const trimmedParagraph = paragraph.trim();
    const questionMatch = trimmedParagraph.match(/^(95-Q\d+:\s*)(.*)$/i);
    const answerMatch = trimmedParagraph.match(/^(A:\s*)(.*)$/i);
    const numberedMatch = paragraph.match(/^(\s*)(\d+)[.)]\s+([\s\S]+)$/);
    const bulletMatch = paragraph.match(/^(\s*)([-*]|o)\s+([\s\S]+)$/);
    const imageMatch = trimmedParagraph.match(/^!\[(.*?)\]\((data:image\/[^)]+)\)$/);
    const tableRows = parseMarkdownTable(trimmedParagraph);
    const footnotes = parseFootnotes(trimmedParagraph);

    if (questionMatch) return { kind: "question", label: questionMatch[1].trim(), text: questionMatch[2].trim() };
    if (answerMatch) return { kind: "answer", label: answerMatch[1].trim(), text: answerMatch[2].trim() };
    if (imageMatch) return { kind: "image", alt: imageMatch[1].trim(), uri: imageMatch[2].trim() };
    if (tableRows) return { kind: "table", rows: tableRows };
    if (footnotes) return { kind: "footnotes", notes: footnotes };
    if (numberedMatch) {
      const listText = splitListLead(normalizeB6ListText(numberedMatch[3].trim()));
      return { kind: "numbered", level: listLevel(numberedMatch[1]), marker: `${numberedMatch[2]}.`, ...listText };
    }
    if (bulletMatch) {
      const listText = splitListLead(bulletMatch[3].trim());
      return { kind: "bullet", level: listLevel(bulletMatch[1]), marker: bulletMatch[2] === "o" ? "o" : "-", ...listText };
    }

    if (chunk.chunkCode === "95-B6" && index > 0) {
      autoNumber += 1;
      const listText = splitListLead(normalizeB6ListText(trimmedParagraph));
      return { kind: "numbered", level: 0, marker: `${autoNumber}.`, ...listText };
    }
    if (chunk.chunkCode === "95-B9" && index > 0) {
      const isNested = /^Gra\s|^חכ״א\s/.test(trimmedParagraph);
      const listText = splitListLead(trimmedParagraph);
      return { kind: "bullet", level: isNested ? 1 : 0, marker: isNested ? "o" : "-", ...listText };
    }

    return { kind: "paragraph", text: trimmedParagraph };
  });
}

function DocumentTable({ rows }: { rows: string[][] }) {
  return (
    <ScrollView horizontal style={localStyles.documentTableScroll}>
      <View style={localStyles.documentTable}>
        {rows.map((row, rowIndex) => (
          <View key={rowIndex} style={[localStyles.documentTableRow, rowIndex === 0 && localStyles.documentTableHeaderRow]}>
            {row.map((cell, cellIndex) => (
              <View key={`${rowIndex}-${cellIndex}`} style={[localStyles.documentTableCell, cellIndex === 0 && localStyles.documentTableCaseCell]}>
                <Text style={[localStyles.documentTableText, rowIndex === 0 && localStyles.documentTableHeaderText]}>{cell}</Text>
              </View>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function DocumentFootnotes({ notes }: { notes: { label: string; text: string }[] }) {
  return (
    <View style={localStyles.documentFootnotes}>
      <Text style={localStyles.documentFootnotesTitle}>Source Notes</Text>
      {notes.map((note) => (
        <View key={note.label} style={localStyles.documentFootnoteRow}>
          <Text style={localStyles.documentFootnoteMarker}>[{note.label}]</Text>
          <Text style={localStyles.documentFootnoteText}>{note.text}</Text>
        </View>
      ))}
    </View>
  );
}

function DocumentImage({ alt, uri }: { alt: string; uri: string }) {
  return (
    <ScrollView horizontal style={localStyles.documentImageScroll}>
      <Image accessibilityLabel={alt} resizeMode="contain" source={{ uri }} style={localStyles.documentImage} />
    </ScrollView>
  );
}

function parseMarkdownTable(text: string) {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 2 || !lines.every((line) => line.includes("|"))) return null;
  const rows = lines
    .filter((line) => !/^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(line))
    .map((line) =>
      line
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((cell) => cell.trim())
    )
    .filter((row) => row.some(Boolean));
  return rows.length >= 2 ? rows : null;
}

function parseFootnotes(text: string) {
  const notes = text
    .split("\n")
    .map((line) => line.trim())
    .map((line) => {
      const match = line.match(/^\[\^?(\d+)\]:\s+([\s\S]+)$/);
      return match ? { label: match[1], text: match[2].trim() } : null;
    })
    .filter((note): note is { label: string; text: string } => Boolean(note));
  return notes.length > 0 ? notes : null;
}

function listLevel(indent: string) {
  return indent.replace(/\t/g, "  ").length >= 2 ? 1 : 0;
}

function normalizeB6ListText(text: string) {
  return text
    .replace(/^ריב״ןquoting/, "ריב״ן - quoting")
    .replace(/^ספר התרומה, רא״ש וטור–/, "ספר התרומה, רא״ש וטור - ")
    .replace(/^רמב״ם –/, "רמב״ם - ")
    .replace(/^איסור והיתר\(quoted by the דרכי משה\) –/, "איסור והיתר (quoted by the דרכי משה) - ");
}

function splitListLead(text: string) {
  const match = text.match(/^(.{1,70}?)(?:\s+[–-]\s*|[–-]\s+)([\s\S]+)$/);
  if (!match) return { text };
  return {
    lead: match[1].trim(),
    text: match[2].trim()
  };
}

function getPreviewDimensions(mode: PreviewSizeMode, screenWidth: number, screenHeight: number) {
  const maxWidth = Math.max(720, screenWidth - 48);
  const maxHeight = Math.max(520, screenHeight - 48);
  const target =
    mode === "compact"
      ? { height: 620, width: 820 }
      : mode === "full"
        ? { height: maxHeight, width: maxWidth }
        : { height: 760, width: 1120 };
  return {
    height: Math.min(maxHeight, Math.max(520, target.height)),
    width: Math.min(maxWidth, Math.max(720, target.width))
  };
}

function isBuilderCategory(sourceType?: ContentSourceType): sourceType is BuilderCategory {
  return sourceType === "notes" || sourceType === "qa" || sourceType === "source";
}

function categoryLabel(category: BuilderCategory) {
  return builderCategories.find((item) => item.key === category)?.label ?? category;
}

function formatPacketDate(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function sameStringArray(first: string[], second: string[]) {
  return first.length === second.length && first.every((value, index) => value === second[index]);
}

function PacketGroup({
  chaburahName,
  compact = false,
  onDeleteDraft,
  onDeletePublished,
  onEditPublished,
  title,
  packets,
  onLoad
}: {
  chaburahName?: string;
  compact?: boolean;
  onDeleteDraft?: (packet: PacketListItem) => void;
  onDeletePublished?: (packet: PacketListItem) => void;
  onEditPublished?: (packet: PacketListItem) => void;
  title: string;
  packets: PacketListItem[];
  onLoad: (packet: PacketListItem) => void;
}) {
  const isDraftGroup = title === "Drafts";
  return (
    <View style={[{ gap: 8 }, compact && localStyles.existingPacketGroup]}>
      <Row>
        <Text style={localStyles.groupTitle}>{title}</Text>
        <Pill label={`${packets.length}`} />
      </Row>
      {packets.length === 0 ? <Text style={styles.muted}>No {title.toLowerCase()} for this week.</Text> : null}
      <View style={compact ? localStyles.existingPacketList : { gap: 10 }}>
        {packets.map((packet) => {
          const displayTitle = isDraftGroup && packet.language !== "he" ? `${chaburahName ?? "Chaburah"} / Week ${packet.week}` : packet.title;
          return (
            <View key={packet.id} style={[localStyles.packetListRow, compact && localStyles.compactPacketListRow]}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.body, materialTextStyle(packet.language)]} numberOfLines={2}>{displayTitle}</Text>
                <MetaText>{materialLanguageName(packet.language)}</MetaText>
                <MetaText>
                  {packet.itemCount} section{packet.itemCount === 1 ? "" : "s"}
                  {formatPacketDate(packet.updatedAt) ? ` - ${formatPacketDate(packet.updatedAt)}` : ""}
                </MetaText>
                {packet.categories.length > 0 ? (
                  <View style={localStyles.packetCategoryPills}>
                    {packet.categories.map((category) => (
                      <Pill key={category} label={categoryLabel(category)} tone={category === "notes" ? "primary" : "success"} />
                    ))}
                  </View>
                ) : null}
              </View>
              <View style={localStyles.packetListActions}>
                <Button
                  label={isDraftGroup ? "Open" : "View/Edit"}
                  onPress={() => {
                    if (!isDraftGroup && onEditPublished) {
                      onEditPublished(packet);
                      return;
                    }
                    onLoad(packet);
                  }}
                  variant="secondary"
                />
                {isDraftGroup && onDeleteDraft ? (
                  <Button label="Delete" onPress={() => onDeleteDraft(packet)} variant="ghost" />
                ) : null}
                {!isDraftGroup && onDeletePublished ? (
                  <Button label="Delete" onPress={() => onDeletePublished(packet)} variant="ghost" />
                ) : null}
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function CoverageLine({ coverage, showEmpty = false }: { coverage: ReviewPacketCoverage[]; showEmpty?: boolean }) {
  if (coverage.length === 0) {
    return showEmpty ? (
      <View style={localStyles.coveragePills}>
        <Pill label="Not Covered Yet" tone="neutral" />
      </View>
    ) : null;
  }
  return (
    <View style={localStyles.coveragePills}>
      {coverage.map((item) => (
        <Pill key={`${item.packetId}-${item.chunkId}`} label={`Covered Week ${item.week}`} tone="success" />
      ))}
    </View>
  );
}

function groupChunksBySection(chunks: ContentChunk[]) {
  const sectionMap = new Map<
    string,
    {
      chunks: ContentChunk[];
      key: string;
      sourceLabel: string;
      title: string;
    }
  >();

  chunks.forEach((chunk) => {
    const sectionCode = sectionCodeForChunk(chunk);
    const key = sectionKeyForChunk(chunk);
    const existing = sectionMap.get(key);
    if (existing) {
      existing.chunks.push(chunk);
      return;
    }
    sectionMap.set(key, {
      chunks: [chunk],
      key,
      sourceLabel: sourceLabelForChunk(chunk),
      title: sectionTitleForChunk(chunk)
    });
  });

  return Array.from(sectionMap.values()).sort((a, b) => {
    const left = a.chunks[0];
    const right = b.chunks[0];
    const compare = (first: string, second: string) => first.localeCompare(second, "en", { numeric: true, sensitivity: "base" });
    return compare(left.programId ?? SUMMER_PROGRAM, right.programId ?? SUMMER_PROGRAM) ||
      compare(left.workbookTitle, right.workbookTitle) ||
      Number(isSupplementalChunk(left)) - Number(isSupplementalChunk(right)) ||
      compare(sectionCodeForChunk(left), sectionCodeForChunk(right));
  }).map((section) => ({
    ...section,
    chunks: section.chunks.sort((a, b) => a.sortOrder - b.sortOrder)
  }));
}

function groupSelectedChunksBySection(chunks: ContentChunk[]) {
  const sectionMap = new Map<
    string,
    {
      chunks: ContentChunk[];
      key: string;
      sourceLabel: string;
      title: string;
    }
  >();

  chunks.forEach((chunk) => {
    const key = sectionKeyForChunk(chunk);
    const existing = sectionMap.get(key);
    if (existing) {
      existing.chunks.push(chunk);
      return;
    }
    sectionMap.set(key, {
      chunks: [chunk],
      key,
      sourceLabel: sourceLabelForChunk(chunk),
      title: sectionTitleForChunk(chunk)
    });
  });

  return Array.from(sectionMap.values());
}

function sectionKeyForChunk(chunk: ContentChunk) {
  return `${chunk.programId ?? SUMMER_PROGRAM}:${chunk.workbookTitle}:${chunk.sourceType}-${sectionCodeForChunk(chunk)}`;
}

function isSupplementalChunk(chunk: ContentChunk) {
  return chunk.sourceType === "notes" && chunk.tags.includes("supplemental");
}

function sectionTitleForChunk(chunk: ContentChunk) {
  if (isSupplementalChunk(chunk)) return /supplemental/i.test(chunk.sectionTitle) ? chunk.sectionTitle : chunk.sectionTitle + " (Supplemental)";
  const sectionCode = sectionCodeForChunk(chunk);
  if (chunk.language === "he" && chunk.sourceType !== "source") {
    const label = hebrewSectionLabels[sectionCode] ?? sectionCode;
    return `${chunk.sourceType === "qa" ? "שאלות ותשובות - " : ""}סעיף ${label}${chunk.sectionTitle && chunk.sectionTitle !== label ? ` - ${chunk.sectionTitle}` : ""}`;
  }
  if (chunk.sourceType === "qa") return chunk.programId !== SUMMER_PROGRAM && /^[A-Z]$/i.test(chunk.sectionKey)
    ? `Q&A - Section ${sectionCode} - ${chunk.sectionTitle}` : `Q&A - ${chunk.workbookTitle}`;
  if (chunk.sourceType === "source") return chunk.sectionTitle || "Source Sheets";
  return `Section ${sectionCode} - ${chunk.sectionTitle}`;
}

function sectionCodeForChunk(chunk: ContentChunk) {
  const sectionCodeMatch = chunk.chunkCode.match(/^95-([A-Z])/);
  if (chunk.sourceType === "qa") return chunk.programId !== SUMMER_PROGRAM && /^[A-Z]$/i.test(chunk.sectionKey)
    ? chunk.sectionKey.toUpperCase() : "Q&A";
  if (chunk.sourceType === "source") return chunk.sectionKey.toUpperCase() || "Sources";
  return sectionCodeMatch?.[1] ?? chunk.sectionKey.toUpperCase();
}

function sourceLabelForChunk(chunk: ContentChunk) {
  if (chunk.sourceType === "qa") return "Q&A folder";
  if (chunk.sourceType === "source") return "Source Sheets folder";
  return "Notes folder";
}

function mapContentChunk(row: any): ContentChunk {
  return {
    language: row.language ?? "en",
    contentDocument: readRichContent(row.content_document),
    programId: row.program_id ?? SUMMER_PROGRAM,
    id: row.id,
    chunkCode: row.chunk_code,
    sourceType: row.source_type,
    siman: row.siman,
    workbookTitle: row.workbook_title,
    sectionKey: row.section_key,
    sectionTitle: row.section_title,
    chunkTitle: row.chunk_title,
    chunkSummary: row.chunk_summary ?? undefined,
    contentMarkdown: row.content_markdown,
    sortOrder: row.sort_order,
    officialShiurNumber: row.official_shiur_number ?? undefined,
    estimatedMinutes: row.estimated_minutes ?? undefined,
    difficulty: row.difficulty,
    tags: Array.isArray(row.tags) ? row.tags : [],
    sourceFileName: row.source_file_name ?? undefined,
    sourceStartPage: row.source_start_page ?? undefined,
    sourceEndPage: row.source_end_page ?? undefined,
    isSelectable: row.is_selectable
  };
}

function mapContentChunkLink(row: any): ContentChunkLink {
  return {
    id: row.id,
    parentChunkId: row.parent_chunk_id,
    relatedChunkId: row.related_chunk_id,
    relationType: row.relation_type
  };
}

function mapPacket(row: any): ReviewPacket {
  return {
    language: row.language ?? "en",
    chunkHeadingOptions: row.chunk_heading_options ?? {},
    programId: row.program_id ?? SUMMER_PROGRAM,
    id: row.id,
    chaburahId: row.chaburah_id,
    title: row.title,
    week: row.week,
    siman: row.siman,
    status: row.status,
    createdBy: row.created_by,
    publishedAt: row.published_at ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapCoverage(row: any): ReviewPacketCoverage {
  return {
    chaburahId: row.chaburah_id,
    week: row.week,
    packetId: row.packet_id,
    packetTitle: row.packet_title,
    chunkId: row.chunk_id,
    chunkCode: row.chunk_code,
    sectionKey: row.section_key,
    sectionTitle: row.section_title,
    sourceType: row.source_type,
    publishedAt: row.published_at ?? undefined
  };
}

const localStyles = StyleSheet.create({
  workspace: {
    alignItems: "stretch",
    flexDirection: "row",
    gap: theme.spacing.sm,
    width: "100%"
  },
  paneSwitch: { flexDirection: "row", gap: 6, padding: 4, borderWidth: 1, borderColor: theme.colors.border,
    borderRadius: 8, backgroundColor: "#FFFFFF" },
  paneButton: { flex: 1, minWidth: 0, minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center",
    gap: 6, paddingHorizontal: 8, paddingVertical: 8, borderRadius: 6 },
  paneButtonActive: { backgroundColor: theme.colors.primary },
  paneButtonText: { fontSize: 13, lineHeight: 19, fontWeight: "700", color: theme.colors.ink, flexShrink: 1, textAlign: "center" },
  iconButton: { width: 44, height: 44, borderRadius: 8, backgroundColor: theme.colors.primarySoft, borderWidth: 1, borderColor: theme.colors.primaryBorder, alignItems: "center", justifyContent: "center" },
  folderHeading: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 },
  fileMain: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 },
  stackedFileRow: { flexDirection: "column", alignItems: "stretch" },
  compactCategoryButton: { paddingHorizontal: 6, paddingVertical: 8, minWidth: 0, minHeight: 54 },
  compactPacketHeading: { flexDirection: "row", alignItems: "center", gap: 8 },
  sourceColumn: {
    flex: 1.15,
    minWidth: 0
  },
  packetColumn: {
    flex: 1,
    minWidth: 0
  },
  columnScroll: {
    maxHeight: 560
  },
  packetScroll: {
    maxHeight: 430
  },
  packetTopAction: {
    alignSelf: "flex-start",
    minWidth: 130
  },
  titleRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: theme.spacing.sm
  },
  titleLabel: {
    color: theme.colors.ink,
    fontSize: 17,
    fontWeight: "900",
    lineHeight: 23
  },
  weekRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8
  },
  folderShell: {
    backgroundColor: theme.colors.surfaceMuted,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    overflow: "hidden"
  },
  folderRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    minHeight: 58,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.sm
  },
  folderText: {
    flex: 1,
    minWidth: 0
  },
  folderTitle: {
    color: theme.colors.ink,
    fontSize: 14,
    fontWeight: "900",
    lineHeight: 19
  },
  folderActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "flex-end",
    minWidth: 154
  },
  packetFolderBody: {
    gap: 8,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.sm
  },
  packetFolderHeader: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    minHeight: 38
  },
  packetFolderActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "flex-start"
  },
  folderChildren: {
    backgroundColor: theme.colors.surface,
    borderTopColor: theme.colors.border,
    borderTopWidth: 1,
    gap: 2,
    paddingBottom: 6,
    paddingLeft: theme.spacing.md,
    paddingRight: theme.spacing.sm,
    paddingTop: 6
  },
  fileRow: {
    alignItems: "center",
    borderRadius: theme.radius.sm,
    flexDirection: "row",
    gap: 8,
    minHeight: 54,
    paddingHorizontal: 8,
    paddingVertical: 7
  },
  fileText: {
    flex: 1,
    minWidth: 0
  },
  selectedFileRow: {
    backgroundColor: theme.colors.primarySoft
  },
  treeLine: {
    alignSelf: "stretch",
    borderLeftColor: theme.colors.border,
    borderLeftWidth: 2,
    width: 10
  },
  fileTitle: {
    color: theme.colors.ink,
    fontSize: 13,
    fontWeight: "800",
    lineHeight: 18
  },
  fileActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "flex-end",
    minWidth: 136
  },
  packetFileRow: {
    borderRadius: theme.radius.sm,
    gap: 6,
    minHeight: 70,
    paddingHorizontal: 8,
    paddingVertical: 7
  },
  packetFileMain: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    minWidth: 0,
    width: "100%"
  },
  packetFileActions: {
    flexDirection: "row",
    flexShrink: 0,
    gap: 6,
    justifyContent: "flex-end"
  },
  packetFileOrderActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    justifyContent: "flex-end",
    paddingLeft: 36
  },
  coveragePills: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    paddingTop: 4
  },
  chunkRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: theme.spacing.sm
  },
  chunkActions: {
    gap: 8,
    minWidth: 96
  },
  chunkTitle: {
    color: theme.colors.ink,
    fontSize: 14,
    fontWeight: "800",
    lineHeight: 19
  },
  packetItem: {
    alignItems: "center",
    borderColor: theme.colors.border,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    flexDirection: "row",
    gap: theme.spacing.sm,
    padding: theme.spacing.sm
  },
  packetTitle: {
    color: theme.colors.ink,
    fontSize: 13,
    fontWeight: "900",
    lineHeight: 18
  },
  itemActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    justifyContent: "flex-end",
    minWidth: 126
  },
  publishActions: {
    alignItems: "stretch",
    borderTopColor: theme.colors.border,
    borderTopWidth: 1,
    gap: 10,
    marginTop: 4,
    paddingTop: 12
  },
  publishedNotice: {
    alignItems: "flex-start",
    backgroundColor: theme.colors.successSoft,
    borderColor: "#B7E4C7",
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    gap: 5,
    padding: theme.spacing.sm
  },
  savePublishActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8
  },
  packetActionButton: {
    flex: 1,
    minWidth: 150
  },
  suggestionBox: {
    backgroundColor: theme.colors.accentSoft,
    borderColor: theme.colors.accentBorder,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    gap: 8,
    padding: theme.spacing.sm
  },
  existingPacketBands: {
    alignItems: "flex-start",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.md
  },
  categorySwitch: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    padding: 6
  },
  categoryButton: {
    alignItems: "center",
    borderColor: theme.colors.border,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    flex: 1,
    gap: 3,
    minHeight: 58,
    justifyContent: "center",
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm
  },
  categoryButtonActive: {
    backgroundColor: theme.colors.primary,
    borderColor: theme.colors.primary
  },
  categoryButtonText: {
    color: theme.colors.ink,
    fontSize: 16,
    fontWeight: "900",
    lineHeight: 21,
    textAlign: "center"
  },
  categoryButtonTextActive: {
    color: "#FFFFFF"
  },
  categoryButtonMeta: {
    color: theme.colors.muted,
    fontSize: 12,
    fontWeight: "800",
    lineHeight: 16
  },
  categoryButtonMetaActive: {
    color: "#E8EEF9"
  },
  existingPacketGroup: {
    flexBasis: 360,
    flexGrow: 1,
    flexShrink: 1,
    maxWidth: "100%",
    minWidth: 0
  },
  existingPacketList: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8
  },
  groupTitle: {
    color: theme.colors.ink,
    fontSize: 15,
    fontWeight: "900"
  },
  packetListRow: {
    alignItems: "center",
    borderColor: theme.colors.border,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.sm,
    padding: theme.spacing.sm
  },
  compactPacketListRow: {
    flexBasis: 260,
    flexGrow: 1
  },
  packetListActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    justifyContent: "flex-end",
    maxWidth: 150
  },
  packetCategoryPills: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    paddingTop: 5
  },
  documentPreviewShell: {
    alignItems: "center",
    backgroundColor: "#EEF2F7",
    borderColor: theme.colors.border,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.lg
  },
  documentPage: {
    backgroundColor: "#FFFFFF",
    borderColor: "#D8DEE8",
    borderRadius: 3,
    borderWidth: 1,
    maxWidth: 820,
    paddingHorizontal: 52,
    paddingVertical: 44,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08,
    shadowRadius: 18,
    width: "100%"
  },
  documentChunk: {
    borderTopColor: theme.colors.border,
    borderTopWidth: 1,
    gap: 8,
    paddingTop: theme.spacing.lg,
    marginTop: theme.spacing.lg
  },
  documentChunkFirst: {
    borderTopWidth: 0,
    marginTop: 0,
    paddingTop: 0
  },
  documentSectionTitle: {
    color: theme.colors.ink,
    fontSize: 19,
    fontWeight: "900",
    lineHeight: 25,
    textAlign: "left",
    writingDirection: "ltr"
  },
  documentQaTitle: {
    color: theme.colors.primary,
    fontSize: 18,
    fontWeight: "900",
    lineHeight: 24,
    textAlign: "left",
    writingDirection: "ltr"
  },
  documentParagraph: {
    color: theme.colors.ink,
    fontSize: 15,
    lineHeight: 25,
    textAlign: "left",
    writingDirection: "ltr"
  },
  documentListRow: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: 10,
    paddingLeft: theme.spacing.md,
    paddingRight: theme.spacing.sm
  },
  documentNestedListRow: {
    paddingLeft: theme.spacing.xl
  },
  documentNumberMarker: {
    color: theme.colors.primary,
    fontSize: 15,
    fontWeight: "900",
    lineHeight: 25,
    minWidth: 28,
    textAlign: "right"
  },
  documentBulletMarker: {
    color: theme.colors.primary,
    fontSize: 18,
    fontWeight: "900",
    lineHeight: 24,
    minWidth: 28,
    textAlign: "right"
  },
  documentListContent: {
    flex: 1,
    gap: 2,
    minWidth: 0
  },
  documentListLead: {
    color: theme.colors.ink,
    fontSize: 15,
    fontWeight: "900",
    lineHeight: 22,
    textAlign: "left",
    writingDirection: "ltr"
  },
  documentListText: {
    color: theme.colors.ink,
    fontSize: 15,
    lineHeight: 25,
    textAlign: "left",
    writingDirection: "ltr"
  },
  documentQuestionBlock: {
    backgroundColor: "#F8FAFC",
    borderColor: theme.colors.border,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    gap: 4,
    padding: theme.spacing.sm
  },
  documentQuestionLabel: {
    color: theme.colors.primary,
    fontSize: 12,
    fontWeight: "900",
    lineHeight: 17,
    textTransform: "uppercase"
  },
  documentQuestionText: {
    color: theme.colors.ink,
    fontSize: 15,
    fontWeight: "800",
    lineHeight: 23,
    textAlign: "left",
    writingDirection: "ltr"
  },
  documentAnswerBlock: {
    borderLeftColor: theme.colors.accent,
    borderLeftWidth: 3,
    gap: 3,
    paddingLeft: theme.spacing.sm
  },
  documentAnswerLabel: {
    color: theme.colors.muted,
    fontSize: 12,
    fontWeight: "900",
    lineHeight: 17,
    textTransform: "uppercase"
  },
  documentAnswerText: {
    color: theme.colors.ink,
    fontSize: 15,
    lineHeight: 24,
    textAlign: "left",
    writingDirection: "ltr"
  },
  documentTableScroll: {
    marginVertical: theme.spacing.sm
  },
  documentTable: {
    borderBottomColor: theme.colors.border,
    borderBottomWidth: 1,
    borderLeftColor: theme.colors.border,
    borderLeftWidth: 1,
    minWidth: 860
  },
  documentTableRow: {
    flexDirection: "row"
  },
  documentTableHeaderRow: {
    backgroundColor: "#F1F5F9"
  },
  documentTableCell: {
    borderRightColor: theme.colors.border,
    borderRightWidth: 1,
    borderTopColor: theme.colors.border,
    borderTopWidth: 1,
    justifyContent: "center",
    minHeight: 48,
    paddingHorizontal: 8,
    paddingVertical: 8,
    width: 128
  },
  documentTableCaseCell: {
    width: 82
  },
  documentTableText: {
    color: theme.colors.ink,
    fontSize: 12,
    lineHeight: 17,
    textAlign: "center",
    writingDirection: "ltr"
  },
  documentTableHeaderText: {
    fontWeight: "900"
  },
  documentFootnotes: {
    borderTopColor: theme.colors.border,
    borderTopWidth: 1,
    gap: 6,
    marginTop: theme.spacing.md,
    paddingTop: theme.spacing.sm
  },
  documentFootnotesTitle: {
    color: theme.colors.muted,
    fontSize: 12,
    fontWeight: "900",
    lineHeight: 17,
    textTransform: "uppercase"
  },
  documentFootnoteRow: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: 8
  },
  documentFootnoteMarker: {
    color: theme.colors.primary,
    fontSize: 12,
    fontWeight: "900",
    lineHeight: 18,
    minWidth: 28,
    textAlign: "right"
  },
  documentFootnoteText: {
    color: theme.colors.muted,
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
    minWidth: 0,
    textAlign: "left",
    writingDirection: "ltr"
  },
  documentImageScroll: {
    borderColor: theme.colors.border,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    marginTop: 4
  },
  documentImage: {
    backgroundColor: "#FFFFFF",
    height: 360,
    minWidth: 820
  },
  previewChunk: {
    borderTopColor: theme.colors.border,
    borderTopWidth: 1,
    gap: 6,
    paddingTop: theme.spacing.md
  },
  previewTitle: {
    color: theme.colors.ink,
    fontSize: 18,
    fontWeight: "900",
    lineHeight: 24
  },
  previewBody: {
    color: theme.colors.ink,
    fontSize: 15,
    lineHeight: 23
  },
  previewBackdrop: {
    alignItems: "center",
    backgroundColor: "rgba(15, 23, 42, 0.45)",
    flex: 1,
    justifyContent: "center",
    padding: theme.spacing.lg
  },
  previewFooter: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
    flexShrink: 0,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
    paddingTop: 10
  },
  previewModal: {
    backgroundColor: theme.colors.background,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    gap: theme.spacing.md,
    maxHeight: "92%",
    padding: theme.spacing.lg,
    position: "relative",
    width: "100%"
  },
  previewTitleBar: {
    alignItems: "center",
    backgroundColor: "#F8FAFC",
    borderColor: theme.colors.border,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.sm,
    justifyContent: "space-between",
    padding: theme.spacing.sm
  },
  previewTitleActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    justifyContent: "flex-end"
  },
  previewSizeControls: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing.sm,
    justifyContent: "space-between"
  },
  modalTitle: {
    color: theme.colors.ink,
    fontSize: 22,
    fontWeight: "900",
    lineHeight: 28
  },
  modalChunkBlock: {
    gap: theme.spacing.sm
  },
  modalChunkTitle: {
    color: theme.colors.ink,
    fontSize: 18,
    fontWeight: "900",
    lineHeight: 24
  },
  previewPage: {
    backgroundColor: "#EEF2F7",
    borderColor: theme.colors.border,
    borderRadius: 4,
    borderWidth: 1,
    maxHeight: 560
  },
  previewPageContent: {
    alignItems: "center",
    paddingHorizontal: 34,
    paddingVertical: 34
  },
  modalDocumentPage: {
    backgroundColor: "#FFFFFF",
    borderColor: "#D8DEE8",
    borderRadius: 3,
    borderWidth: 1,
    maxWidth: 1060,
    paddingHorizontal: 48,
    paddingVertical: 42,
    width: "100%"
  },
  previewParagraph: {
    color: theme.colors.ink,
    fontSize: 16,
    lineHeight: 27
  }
});
