import { useCallback, useState } from "react";
import {
  fetchCollaborationModes,
  fetchExperimentalFeatures,
  fetchSkillsByCwd,
  fetchVisibleModels,
} from "../features/app-api";
import type { CollaborationModeMask, ExperimentalFeature, ModelListItem, SkillsByCwd } from "../types/app";

export function useAppCatalogs(): {
  modelList: ModelListItem[] | null;
  modelListLoading: boolean;
  modelListError: string | null;
  loadModels: () => Promise<ModelListItem[] | null>;

  experimentalList: ExperimentalFeature[] | null;
  experimentalLoading: boolean;
  experimentalError: string | null;
  loadExperimental: () => Promise<void>;

  skillsList: SkillsByCwd[] | null;
  skillsLoading: boolean;
  skillsError: string | null;
  loadSkills: () => Promise<void>;

  collaborationList: CollaborationModeMask[] | null;
  collaborationLoading: boolean;
  collaborationError: string | null;
  loadCollaborationModes: () => Promise<CollaborationModeMask[]>;
} {
  const [modelList, setModelList] = useState<ModelListItem[] | null>(null);
  const [modelListLoading, setModelListLoading] = useState(false);
  const [modelListError, setModelListError] = useState<string | null>(null);

  const [experimentalList, setExperimentalList] = useState<ExperimentalFeature[] | null>(null);
  const [experimentalLoading, setExperimentalLoading] = useState(false);
  const [experimentalError, setExperimentalError] = useState<string | null>(null);

  const [skillsList, setSkillsList] = useState<SkillsByCwd[] | null>(null);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillsError, setSkillsError] = useState<string | null>(null);

  const [collaborationList, setCollaborationList] = useState<CollaborationModeMask[] | null>(null);
  const [collaborationLoading, setCollaborationLoading] = useState(false);
  const [collaborationError, setCollaborationError] = useState<string | null>(null);

  const loadModels = useCallback(async (): Promise<ModelListItem[] | null> => {
    if (modelList) return modelList;
    if (modelListLoading) return modelList;
    setModelListLoading(true);
    setModelListError(null);
    try {
      const visible = await fetchVisibleModels();
      setModelList(visible);
      return visible;
    } catch (err) {
      setModelListError(String(err));
      setModelList(null);
      return null;
    } finally {
      setModelListLoading(false);
    }
  }, [modelList, modelListLoading]);

  const loadExperimental = useCallback(async (): Promise<void> => {
    if (experimentalLoading) return;
    setExperimentalLoading(true);
    setExperimentalError(null);
    try {
      const items = await fetchExperimentalFeatures();
      setExperimentalList(items);
    } catch (err) {
      setExperimentalError(String(err));
      setExperimentalList(null);
    } finally {
      setExperimentalLoading(false);
    }
  }, [experimentalLoading]);

  const loadSkills = useCallback(async (): Promise<void> => {
    if (skillsLoading) return;
    setSkillsLoading(true);
    setSkillsError(null);
    try {
      const items = await fetchSkillsByCwd();
      setSkillsList(items);
    } catch (err) {
      setSkillsError(String(err));
      setSkillsList(null);
    } finally {
      setSkillsLoading(false);
    }
  }, [skillsLoading]);

  const loadCollaborationModes = useCallback(async (): Promise<CollaborationModeMask[]> => {
    if (collaborationList) return collaborationList;
    if (collaborationLoading) return [];
    setCollaborationLoading(true);
    setCollaborationError(null);
    try {
      const items = await fetchCollaborationModes();
      setCollaborationList(items);
      return items;
    } catch (err) {
      setCollaborationError(String(err));
      setCollaborationList(null);
      return [];
    } finally {
      setCollaborationLoading(false);
    }
  }, [collaborationList, collaborationLoading]);

  return {
    modelList,
    modelListLoading,
    modelListError,
    loadModels,
    experimentalList,
    experimentalLoading,
    experimentalError,
    loadExperimental,
    skillsList,
    skillsLoading,
    skillsError,
    loadSkills,
    collaborationList,
    collaborationLoading,
    collaborationError,
    loadCollaborationModes,
  };
}

