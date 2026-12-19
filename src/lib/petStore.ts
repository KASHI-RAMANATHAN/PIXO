import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  todayIsoDate,
  type CompanionPlanTier,
  type CuteSpeech,
  type HumorLevel,
  type PersonalityMode,
  type PetProfile,
  type PetSpecies,
  type PetTaskRecord,
  type PetTaskStep,
  type RoomTheme,
  type TaskCategory,
} from './petCatalog';

function makeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now()}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`.slice(0, 128);
}

export async function fetchPetProfile(uid: string): Promise<PetProfile | null> {
  const path = `users/${uid}/private/pet`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'pet'));
    if (!snap.exists()) return null;
    const raw = snap.data() as PetProfile;
    return {
      ...raw,
      humorLevel: raw.humorLevel || 'witty',
      cuteSpeech: raw.cuteSpeech || 'kaomoji',
      dailyAiUsed: typeof raw.dailyAiUsed === 'number' ? raw.dailyAiUsed : 0,
      dailyAiDate: raw.dailyAiDate || todayIsoDate(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function createDefaultPetProfile(
  uid: string,
  options?: { name?: string; species?: PetSpecies }
): Promise<PetProfile> {
  const path = `users/${uid}/private/pet`;
  const data: PetProfile = {
    ownerId: uid,
    name: (options?.name?.trim() || 'Pip').slice(0, 32),
    species: options?.species || 'shiba',
    personalityMode: 'bestie',
    humorLevel: 'witty',
    cuteSpeech: 'kaomoji',
    dailyAiUsed: 0,
    dailyAiDate: todayIsoDate(),
    hunger: 78,
    energy: 86,
    mood: 84,
    coins: 60,
    xp: 0,
    level: 1,
    streakDays: 1,
    equippedHat: '',
    roomTheme: 'sunny_loft',
    unlockedItems: [],
    planTier: 'free',
  };
  try {
    await setDoc(doc(db, 'users', uid, 'private', 'pet'), {
      ...data,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return data;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updatePetProfile(
  uid: string,
  patch: Partial<{
    name: string;
    species: PetSpecies;
    personalityMode: PersonalityMode;
    humorLevel: HumorLevel;
    cuteSpeech: CuteSpeech;
    dailyAiUsed: number;
    dailyAiDate: string;
    hunger: number;
    energy: number;
    mood: number;
    coins: number;
    xp: number;
    level: number;
    streakDays: number;
    equippedHat: string;
    roomTheme: RoomTheme;
    unlockedItems: string[];
    planTier: CompanionPlanTier;
  }>
): Promise<void> {
  const path = `users/${uid}/private/pet`;
  const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.name !== undefined) clean.name = patch.name.trim().slice(0, 32) || 'Pip';
  if (patch.species !== undefined) clean.species = patch.species;
  if (patch.personalityMode !== undefined) clean.personalityMode = patch.personalityMode;
  if (patch.humorLevel !== undefined) clean.humorLevel = patch.humorLevel;
  if (patch.cuteSpeech !== undefined) clean.cuteSpeech = patch.cuteSpeech;
  if (patch.dailyAiUsed !== undefined) clean.dailyAiUsed = Math.max(0, Math.min(500, Math.round(patch.dailyAiUsed)));
  if (patch.dailyAiDate !== undefined) clean.dailyAiDate = patch.dailyAiDate.slice(0, 10);
  if (patch.hunger !== undefined) clean.hunger = Math.max(0, Math.min(100, Math.round(patch.hunger)));
  if (patch.energy !== undefined) clean.energy = Math.max(0, Math.min(100, Math.round(patch.energy)));
  if (patch.mood !== undefined) clean.mood = Math.max(0, Math.min(100, Math.round(patch.mood)));
  if (patch.coins !== undefined) clean.coins = Math.max(0, Math.min(1_000_000, Math.round(patch.coins)));
  if (patch.xp !== undefined) clean.xp = Math.max(0, Math.min(10_000_000, Math.round(patch.xp)));
  if (patch.level !== undefined) clean.level = Math.max(1, Math.min(99, Math.round(patch.level)));
  if (patch.streakDays !== undefined) clean.streakDays = Math.max(0, Math.min(10_000, Math.round(patch.streakDays)));
  if (patch.equippedHat !== undefined) clean.equippedHat = patch.equippedHat.slice(0, 40);
  if (patch.roomTheme !== undefined) clean.roomTheme = patch.roomTheme;
  if (patch.unlockedItems !== undefined) clean.unlockedItems = patch.unlockedItems.slice(0, 30);
  if (patch.planTier !== undefined) clean.planTier = patch.planTier;

  try {
    await updateDoc(doc(db, 'users', uid, 'private', 'pet'), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchPetTasks(uid: string): Promise<PetTaskRecord[]> {
  const path = 'petTasks';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(60));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PetTaskRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createPetTask(
  uid: string,
  input: {
    title: string;
    prompt: string;
    category: TaskCategory;
    petReaction: string;
    summary: string;
    draftText: string;
    steps: PetTaskStep[];
    coinsReward: number;
  }
): Promise<PetTaskRecord> {
  const id = makeId('tsk');
  const path = `petTasks/${id}`;
  const cleanSteps = input.steps.slice(0, 10).map((s, idx) => ({
    id: s.id || `s_${idx + 1}`,
    label: s.label.slice(0, 120),
    detail: s.detail.slice(0, 400),
    durationMin: Math.max(1, Math.min(240, Math.round(s.durationMin || 10))),
    done: Boolean(s.done),
  }));
  if (cleanSteps.length === 0) {
    throw new Error('A task must contain at least one step.');
  }
  const completedCount = cleanSteps.filter((s) => s.done).length;
  const data = {
    ownerId: uid,
    title: input.title.trim().slice(0, 100) || 'Companion errand',
    prompt: input.prompt.trim().slice(0, 800),
    category: input.category,
    petReaction: input.petReaction.slice(0, 200),
    summary: input.summary.slice(0, 400),
    draftText: input.draftText.slice(0, 3000),
    steps: cleanSteps,
    completedCount,
    status: (completedCount === cleanSteps.length ? 'completed' : 'active') as 'active' | 'completed',
    coinsReward: Math.max(1, Math.min(200, Math.round(input.coinsReward || 25))),
  };

  try {
    await setDoc(doc(db, 'petTasks', id), {
      ...data,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { id, ...data };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updatePetTaskProgress(
  taskId: string,
  steps: PetTaskStep[]
): Promise<{ completedCount: number; status: 'active' | 'completed' }> {
  const path = `petTasks/${taskId}`;
  const cleanSteps = steps.slice(0, 10);
  const completedCount = cleanSteps.filter((s) => s.done).length;
  const status: 'active' | 'completed' = completedCount >= cleanSteps.length ? 'completed' : 'active';
  try {
    await updateDoc(doc(db, 'petTasks', taskId), {
      steps: cleanSteps,
      completedCount,
      status,
      updatedAt: serverTimestamp(),
    });
    return { completedCount, status };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deletePetTask(taskId: string): Promise<void> {
  const path = `petTasks/${taskId}`;
  try {
    await deleteDoc(doc(db, 'petTasks', taskId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
