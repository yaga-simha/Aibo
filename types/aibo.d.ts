// Ambient TypeScript declarations for Aibo's zero-build browser & UMD JS modules.
// Verified with `npx -y typescript@latest --noEmit -p tsconfig.core.json` and `-p jsconfig.json`.

interface AiboIconOptions {
  size?: number;
  className?: string;
  strokeWidth?: number;
  title?: string;
}

interface AiboIconsApi {
  readonly VERSION?: string;
  svg(name: string, options?: AiboIconOptions): string;
  brandMark(size?: number, extraClass?: string): string;
  brandBadge(size?: number, extraClass?: string): string;
  has(name: string): boolean;
  names(): string[];
}

interface CurrencyConfig {
  code: string;
  symbol: string;
  locale: string;
  atlasUnit?: string;
  atlasDivisor?: number;
}

interface SelfGraph {
  id?: string;
  capitalCeiling?: number;
  runwayMonths?: number;
  weeklyHoursAvailable?: number;
  paybackHorizonDays?: number;
  riskTolerance?: "conservative" | "balanced" | "aggressive" | string;
  antiGoals?: Array<Record<string, any> | string>;
  verifiableSkills?: Array<Record<string, any> | string>;
  ownedAssets?: Array<Record<string, any> | string>;
  socialAgency?: Array<Record<string, any> | string>;
  interests?: Array<Record<string, any> | string>;
  groundRealitiesNote?: string;
  [key: string]: any;
}

interface EvidenceAtom {
  id: string;
  opportunityId?: string;
  opportunityIds?: string[];
  claim: string;
  category?: string;
  confidence?: "Verified" | "Assumed" | "Contradicted" | "Unknown" | string;
  riskWeight?: number;
  evidenceMode?: "desk" | "market" | string;
  sourceUrl?: string;
  contradictsId?: string | null;
  stance?: string;
  commitmentTier?: string;
  [key: string]: any;
}

interface ValidationBet {
  id: string;
  opportunityId: string;
  evidenceId?: string;
  title?: string;
  hypothesis: string;
  successMetric: string;
  deadline?: string;
  timeBoxHours?: number;
  budgetUsd?: number;
  status?: "planned" | "running" | "passed" | "failed" | string;
  outcome?: string;
  [key: string]: any;
}

interface ThoughtRecord {
  id: string;
  title?: string;
  body?: string;
  kind?: string;
  tags?: string[];
  energyScore?: number;
  status?: string;
  linkedIdeaIds?: string[];
  linkedResourceKeys?: string[];
  promotedIdeaId?: string;
  [key: string]: any;
}

interface IdeaLink {
  id: string;
  sourceType?: string;
  sourceId: string;
  targetType?: string;
  targetId: string;
  relation: string;
  note?: string;
  strength?: number;
  origin?: string;
  [key: string]: any;
}

interface EntityRecord {
  id: string;
  name: string;
  role: string;
  entityKind?: string;
  tags?: string[];
  status?: string;
  linkedIdeaIds?: string[];
  equivalenceClassIds?: string[];
  capabilities?: Array<Record<string, any>>;
  needs?: Array<Record<string, any>>;
  stageAssignments?: Array<Record<string, any>>;
  momTest?: Record<string, any>;
  [key: string]: any;
}

interface ResearchJob {
  id: string;
  jobType?: string;
  status?: string;
  targetRunner?: string;
  title?: string;
  opportunityId?: string;
  evidenceId?: string;
  params?: Record<string, any>;
  alerts?: Array<Record<string, any>>;
  events?: Array<Record<string, any>>;
  [key: string]: any;
}

interface AutopilotConfig {
  enabled?: boolean;
  defaultTargetRunner?: string;
  autoChainRecommendedGaps?: boolean;
  autoEnqueueCircuitDefects?: boolean;
  circuitDefectLimit?: number;
  maxChainDepth?: number;
  [key: string]: any;
}

interface UnitEcon {
  capex?: number;
  landedBom?: number;
  outsourcedMfg?: number;
  pkgShip?: number;
  sellPrice?: number;
  targetMonthlyUnits?: number;
  initialInventory?: number;
  scrapPct?: number;
  liquidationPct?: number;
  lastSyncedCircuitCapex?: number | null;
  lastSyncedCircuitDirectBom?: number | null;
  lastSyncedPreSyncCapex?: number | null;
  lastSyncedPreSyncBom?: number | null;
  [key: string]: any;
}

interface Candidate {
  id: string;
  name: string;
  track?: string;
  reviewStatus?: string;
  oppStatus?: string;
  buyer?: string;
  whatItIs?: string;
  econ?: UnitEcon;
  knockouts?: Record<string, boolean>;
  flags?: Record<string, boolean>;
  scores?: Record<string, number>;
  dossier?: Record<string, any>;
  resources?: Record<string, any>;
  killCriteria?: Array<Record<string, any> | string>;
  killReason?: string;
  outputCapability?: string;
  outputDomain?: string;
  outputUnitCost?: number | null;
  [key: string]: any;
}

interface McdaScore {
  personal_edge: number;
  market_pull: number;
  confidence: number;
  effort: number;
  interest_fit?: number;
  composite?: number;
  quadrant?: string;
  [key: string]: any;
}

interface ConstraintEval {
  passes: boolean;
  metrics?: Record<string, any>;
  breaches?: Array<Record<string, any>>;
  [key: string]: any;
}

interface MetaBundle {
  founderConstraints?: Record<string, any>;
  knockouts?: Record<string, any>;
  rubric?: Record<string, any>;
  coherenceRules?: Record<string, any>;
  ecosystemRules?: Record<string, any>;
  taxonomy?: Record<string, any>;
  narrativePolicy?: Record<string, any>;
  circuitTemplates?: { version?: string; templates?: CircuitTemplate[]; [key: string]: any };
  [key: string]: any;
}

interface AiboState {
  profile?: Record<string, any>;
  selfGraph?: SelfGraph;
  candidates?: Candidate[];
  entities?: EntityRecord[];
  evidence?: EvidenceAtom[];
  validationBets?: ValidationBet[];
  thoughts?: ThoughtRecord[];
  ideaLinks?: IdeaLink[];
  resources?: Array<Record<string, any>>;
  equivalenceClasses?: Array<Record<string, any>>;
  stageAssignments?: StageAssignment[];
  circuitFlows?: CircuitFlow[];
  canvasLayouts?: CanvasLayout[];
  autopilotConfig?: AutopilotConfig;
  researchQueueSummary?: Record<string, any>;
  unreadResearchAlerts?: Array<Record<string, any>>;
  [key: string]: any;
}

interface UiContext {
  state: AiboState;
  decisionState?: Record<string, any> | null;
  resourceGraph?: Record<string, any> | null;
  openEntityModal?: (ent?: any) => void;
  openResourceAssetModal?: (res?: any) => void;
  openEquivalenceClassModal?: (pool?: any) => void;
  openStageReuseModal?: (opts?: Record<string, any>) => void;
  deleteEquivalenceClass?: (poolId: string) => Promise<void>;
  saveEntityCapability?: (entityId: string, cap: Record<string, any>) => Promise<void>;
  deleteEntityCapability?: (entityId: string, capId: string) => Promise<void>;
  synthesizeReverseCircuits?: (opts?: Record<string, any>) => Promise<Record<string, any>>;
  materializeReverseCircuit?: (blueprintId: string, opts?: Record<string, any>) => Promise<Record<string, any>>;
  simulateIdeaCashCycle?: (ideaId: string, overrides?: Record<string, any>) => Promise<CashCycleSimulation>;
  fetchPortfolioLeverage?: () => Promise<Record<string, any>>;
  onRecycleOpportunity?: (ideaId: string, killReason?: string) => Promise<Record<string, any>>;
  fetchSalvageManifest?: (ideaId: string) => Promise<Record<string, any>>;
  onRestoreOpportunity?: (ideaId: string, targetStatus?: string) => Promise<Record<string, any>>;
  wireCircuitFlow?: (payload: Record<string, any>) => Promise<Record<string, any>>;
  simulateNodeShock?: {
    (payload: Record<string, any>): Promise<NodeShockSimulation>;
    (nodeType: string, nodeId: string, shockType?: string, magnitude?: number, autoFailover?: boolean): Promise<NodeShockSimulation>;
  };
  applyShockFailover?: {
    (payload: Record<string, any>): Promise<Record<string, any>>;
    (nodeType: string, nodeId: string, shockType?: string, magnitude?: number, assignmentIds?: string[]): Promise<Record<string, any>>;
  };
  planPortfolioSequence?: (options?: Record<string, any>) => Promise<PortfolioSequencePlan>;
  recordStageActuals?: (assignmentId: string, payload: Record<string, any>) => Promise<Record<string, any>>;
  getIdeaVariance?: (ideaId: string) => Promise<CircuitVarianceReport | null>;
  listCircuitTemplates?: () => Promise<{ ok: boolean; templates: CircuitTemplate[]; count: number } | CircuitTemplate[]>;
  instantiateCircuitTemplate?: (
    templateIdOrPayload: string | { templateId: string; customTitle?: string; overrides?: Record<string, any>; [key: string]: any },
    customTitle?: string,
    overrides?: Record<string, any>
  ) => Promise<Record<string, any>>;
  exportCircuitPack?: (ideaId: string, opts?: { download?: boolean; [key: string]: any }) => Promise<CircuitPack | null>;
  importCircuitPack?: (payload: Record<string, any>, dryRun?: boolean, conflictPolicy?: string) => Promise<Record<string, any>>;
  engine?: VentureEngine | Record<string, any>;
  escapeHtml?: (val: any) => string;
  fmtMoney?: (val: any) => string;
  fmtCompact?: (val: any) => string;
  [key: string]: any;
}

interface Window {
  AiboIcons?: AiboIconsApi;
  VentureEngine?: VentureEngine | Record<string, any>;
  VentureSpline?: Record<string, any>;
  Spline?: Record<string, any>;
  VentureCache?: Record<string, any>;
  VentureAtlas?: Record<string, any>;
  VentureIdeaDetail?: Record<string, any>;
  VentureResources?: Record<string, any>;
  VentureEcosystem?: Record<string, any>;
  VentureDecisionUI?: Record<string, any>;
  VentureKnowledgeUI?: Record<string, any>;
  VentureCircuitGraph?: VentureCircuitGraphApi;
  VentureQueueUI?: Record<string, any>;
  VentureWikiUI?: Record<string, any>;
  VentureDemoTour?: Record<string, any>;
  VentureAppHooks?: Record<string, any>;
  cytoscape?: any;
  cytoscapeDagre?: any;
  dagre?: any;
  SEED_DATA?: AiboState;
  [key: string]: any;
}

interface IdeaCircuitDefects {
  missingHops: string[];
  spofFuses: Array<Record<string, any>>;
  highResistanceHops: Array<Record<string, any>>;
}

interface IdeaCircuitEvaluation {
  ideaId: string;
  verdict: "CLOSED_PROFITABLE" | "CLOSED_FRAGILE" | "CASH_STALLED" | "OPEN_NO_SUPPLY" | "OPEN_NO_DEMAND" | string;
  circuitDefects: IdeaCircuitDefects;
  circuitCapex: number;
  circuitDirectBom: number;
  circuitVariableCost: number;
  circuitLeadTimeDays: number;
  amortizedCapexSavings: number;
  impliedContributionMargin: number;
  impliedGrossMarginPct: number;
  impliedBreakEvenUnitsMo: number | null;
  circuitTotalCapitalAtRisk: number;
  baselineCapex?: number;
  baselineVariableCost?: number;
  baselineLeadTimeDays?: number;
  baselineGrossMarginPct?: number;
  baselineBreakEvenUnitsMo?: number | null;
  subIdeaIds: string[];
  hasExplicitFlows: boolean;
  flowCount: number;
  stageAssignmentCount: number;
}

interface StageAssignment {
  id: string;
  ideaId: string;
  stage: string;
  sequenceStep?: number;
  assigneeType: "entity" | "resource" | "equivalence_class" | "idea" | string;
  assigneeId: string;
  roleInStage?: string;
  capabilityId?: string;
  equivalenceClassId?: string;
  isSwappable?: boolean;
  isPrimary?: boolean;
  quantityOrScope?: string;
  costEstimate?: number;
  status?: "planned" | "active" | "verified" | "backup" | "replaced" | "salvaged" | string;
  paymentTermsDays?: number;
  upfrontDepositPct?: number;
  billingCadence?: "one_time" | "monthly" | "annual" | string;
  preSalvageStatus?: string;
  actualUnitCost?: number | null;
  actualLeadDays?: number | null;
  actualSourceNote?: string;
  actualVerifiedAt?: string;
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
}

interface CircuitFlow {
  id: string;
  ideaId: string;
  fromNodeType: "entity" | "resource" | "equivalence_class" | "idea" | "thought" | string;
  fromNodeId: string;
  toNodeType: "entity" | "resource" | "equivalence_class" | "idea" | "thought" | string;
  toNodeId: string;
  flowType: "agency" | "material" | "data" | "capital" | "revenue" | string;
  stage: string;
  label?: string;
  unitValueUsd?: number;
  latencyDays?: number;
  paymentTermsDays?: number;
  upfrontDepositPct?: number;
  billingCadence?: "one_time" | "monthly" | "annual" | string;
  notes?: string;
  isInferred?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

interface ReverseCircuitBlueprint {
  blueprintId: string;
  proposedTitle: string;
  preWiredPct: number;
  trustScore: number;
  estimatedCapexUsd: number;
  matchedProviderUnits: Array<Record<string, any>>;
  matchedBuyerUnits: Array<Record<string, any>>;
  matchedSubIdeas: Array<Record<string, any>>;
  matchedBenchAssets: Array<Record<string, any>>;
  matchedChannelUnits?: Array<Record<string, any>>;
  missingHops: Array<Record<string, any> | string>;
  rationale: string;
  compatibilityScore?: number;
  scoreBreakdown?: Record<string, any>;
  nodeKeys?: string[];
  proposedFlows?: Array<Record<string, any>>;
  projectedEconomics?: Record<string, any>;
}

interface CashCycleDailyPoint {
  day: number;
  inflowUsd: number;
  outflowUsd: number;
  netDailyUsd: number;
  cumulativeCashUsd: number;
  creditDrawnUsd: number;
  creditInterestUsd: number;
}

interface CashCycleSimulation {
  ideaId: string;
  daysInventoryAndBuild: number;
  daysPayableOutstanding: number;
  daysSalesOutstanding: number;
  cashConversionCycleDays: number;
  peakWorkingCapitalDrawUsd: number;
  peakDrawDay: number;
  endingCashDay90Usd: number;
  isNegativeWorkingCapital: boolean;
  passesCapitalCeiling: boolean;
  cashStalled: boolean;
  totalCreditInterestUsd: number;
  dailyCashCurve: CashCycleDailyPoint[];
  bufferDelta: Record<string, number>;
  effectiveTerms?: Record<string, any>;
}

interface PortfolioAgencyLeverage {
  entityId: string;
  name: string;
  role: string;
  roleGroup: string;
  activeIdeaCount: number;
  totalStageSlots: number;
  projectedMonthlySpendUsd: number;
  projectedAnnualSpendUsd: number;
  portfolioConcentrationPct: number;
  moqPoolingEligible: boolean;
  negotiationPlaybook: string;
  sharedIdeaBreakdown: Array<Record<string, any>>;
}

interface DualSidedEntity {
  entityId: string;
  name: string;
  role: string;
  supplyRoles: string[];
  demandRoles: string[];
  supplyIdeaIds: string[];
  demandIdeaIds: string[];
  warmBridgeRecommendation: string;
}

interface SalvageManifest {
  killedIdeaId: string;
  salvagedAssignmentCount: number;
  recycledUnits: Array<Record<string, any>>;
  newReuseMatches: ReverseCircuitBlueprint[];
  freedCapitalUsd: number;
}

interface NodeShockTarget {
  nodeType: "entity" | "resource" | "idea" | string;
  nodeId: string;
  nodeName: string;
  nodeKey: string;
}

interface NodeShockIdeaImpact {
  ideaId: string;
  ideaTitle: string;
  isDirectHit: boolean;
  hopDepth: number;
  beforeVerdict: string;
  afterVerdict: string;
  afterUnmitigatedVerdict: string;
  afterMitigatedVerdict: string;
  mitigationStatus: "tripped" | "degraded" | "mitigated" | "unaffected" | string;
  unmitigatedRevenueAtRiskUsd: number;
  mitigatedRevenueAtRiskUsd: number;
  monthlyMarginDeltaUsd: number;
}

interface NodeShockAffectedSlot {
  assignmentId: string;
  ideaId: string;
  stage: string;
  poolId: string;
  beforeVerdict: string;
  afterVerdict: string;
  failoverAvailable: boolean;
  recommendedBackupType: string | null;
  recommendedBackupId: string | null;
  recommendedBackupName: string | null;
  failoverCostDeltaUsd: number;
  failoverLeadDaysDelta: number;
}

interface NodeShockFailoverStep {
  assignmentId: string;
  ideaId: string;
  stage: string;
  poolId: string;
  oldAssigneeType: string;
  oldAssigneeId: string;
  newAssigneeType: string;
  newAssigneeId: string;
  newAssigneeName: string;
  failoverCostDeltaUsd: number;
  failoverLeadDaysDelta: number;
}

interface NodeShockSimulation {
  ok: boolean;
  target: NodeShockTarget;
  shockType: "offline" | "cost_spike" | "latency_shock" | string;
  magnitude: number;
  autoFailover: boolean;
  blastRadiusScore: number;
  affectedIdeaIds: string[];
  affectedNodeKeys: string[];
  monthlyRevenueAtRiskUsd: number;
  unmitigatedMonthlyRevenueAtRiskUsd: number;
  mitigatedMonthlyRevenueAtRiskUsd: number;
  monthlyMarginDeltaUsd: number;
  affectedIdeas: NodeShockIdeaImpact[];
  affectedSlots: NodeShockAffectedSlot[];
  failoverPlan: NodeShockFailoverStep[];
}

interface PortfolioSequenceItem {
  waveIndex: number;
  startMonth: number;
  liveMonth: number;
  ideaId: string;
  ideaTitle: string;
  effectiveCapexUsd: number;
  amortizedSavingsUsd: number;
  weeklyHours: number;
  monthlyNetContributionUsd: number;
  unlocksDownstreamIds: string[];
}

interface PortfolioSequenceExcludedItem {
  ideaId: string;
  ideaTitle: string;
  reason: "hours_cap" | "capital_cap" | "unclosed_circuit" | "cycle_blocked" | string;
  detail: string;
}

interface PortfolioSequenceMonthPoint {
  month: number;
  activeIdeaIds: string[];
  launchingIdeaIds: string[];
  hoursUsed: number;
  capexOutflowUsd: number;
  operatingInflowUsd: number;
  netCashflowUsd: number;
  cumulativeCashUsd: number;
}

interface PortfolioSequencePlan {
  ok: boolean;
  horizonMonths: number;
  maxConcurrentIdeas: number;
  reinvestSurplus: boolean;
  constraints: {
    capitalCeilingUsd: number;
    weeklyHoursAvailable: number;
  };
  selectedSequence: PortfolioSequenceItem[];
  excludedIdeas: PortfolioSequenceExcludedItem[];
  monthByMonthTimeline: PortfolioSequenceMonthPoint[];
  totalHorizonNetProfitUsd: number;
  peakCapitalDrawUsd: number;
  peakWeeklyHours: number;
  sharedCapexAvoidedUsd: number;
}

interface CircuitVarianceHop {
  assignmentId: string;
  stage: string;
  assigneeType: string;
  assigneeId: string;
  assigneeName?: string;
  modeledCostUsd: number;
  actualUnitCost: number | null;
  effectiveCostUsd: number;
  costVarianceUsd: number;
  costVariancePct: number;
  modeledLeadDays: number;
  actualLeadDays: number | null;
  leadTimeVarianceDays: number;
  hasActualCost: boolean;
  hasActualLead: boolean;
  calibrationStatus: "verified_on_track" | "cost_overrun" | "faster_cheaper" | "uncalibrated" | string;
  actualSourceNote?: string;
  actualVerifiedAt?: string;
}

interface CircuitVarianceReport {
  ok: boolean;
  ideaId: string;
  calibrationPct: number;
  totalModeledCostUsd: number;
  totalActualOrEstCostUsd: number;
  netCostDriftPct: number;
  netLeadTimeDriftDays: number;
  linkedLedgerOutflowUsd?: number;
  linkedLedgerInflowUsd?: number;
  linkedBeliefSignals?: Array<Record<string, any>>;
  hops: CircuitVarianceHop[];
}

interface CircuitTemplateStage {
  key: string;
  stage: string;
  sequenceStep: number;
  roleInStage?: string;
  assigneeKind: "entity" | "resource" | "equivalence_class" | string;
  placeholderName?: string;
  roleOrCategory?: string;
  resourceDomain?: string;
  costEstimate?: number;
  leadTimeDays?: number;
  paymentTermsDays?: number;
  upfrontDepositPct?: number;
  billingCadence?: string;
  equivalencePoolKey?: string;
}

interface CircuitTemplateEquivalencePool {
  key: string;
  name: string;
  domainKind: string;
  switchingCost?: string;
  substitutionCriteria?: string;
  members: Array<Record<string, any>>;
}

interface CircuitTemplateFlow {
  fromStageKey: string;
  toStageKey: string;
  flowType: string;
  stage: string;
  label?: string;
  unitValueUsd?: number;
  latencyDays?: number;
  paymentTermsDays?: number;
  upfrontDepositPct?: number;
  billingCadence?: string;
}

interface CircuitTemplate {
  id: string;
  title: string;
  description: string;
  track: string;
  outputCapability?: string;
  outputDomain?: string;
  outputUnitCost?: number;
  defaults: Record<string, any>;
  stages: CircuitTemplateStage[];
  equivalencePools?: CircuitTemplateEquivalencePool[];
  flows: CircuitTemplateFlow[];
}

interface CircuitPack {
  ok?: boolean;
  schemaVersion: "circuit_pack_1.0" | string;
  exportedAt?: string;
  rootIdeaId: string;
  ideas: Candidate[];
  entities: EntityRecord[];
  resources: Array<Record<string, any>>;
  equivalenceClasses: Array<Record<string, any>>;
  stageAssignments: StageAssignment[];
  circuitFlows: CircuitFlow[];
}

interface VentureEngine {
  tokenizeCircuitText?(text: any): string[];
  scoreReverseCircuitMatch?(supplyNode: any, demandNode: any, context?: any, meta?: any): Record<string, any>;
  synthesizeReverseCircuitsPure?(context: any, options?: any, meta?: any): ReverseCircuitBlueprint[];
  simulateCashConversionCycle?(ideaObj: any, circuitContext?: any, overrides?: any, meta?: any): CashCycleSimulation;
  evaluateIdeaCircuit?(idea: any, context?: any, opts?: any): IdeaCircuitEvaluation;
  evaluateAllCircuits?(context?: any): Record<string, IdeaCircuitEvaluation>;
  simulateCircuitSwap?(assignmentId: string, newAssigneeId: string, newAssigneeType?: string, cascadeScope?: string, context?: any): CircuitSwapPreview;
  simulateNodeShock?(nodeType: string, nodeId: string, shockType?: string, magnitude?: number, autoFailover?: boolean, context?: Record<string, any> | null): NodeShockSimulation;
  computePortfolioSequencePlan?(context?: Record<string, any> | null, options?: Record<string, any> | null, meta?: Record<string, any> | null): PortfolioSequencePlan;
  [key: string]: any;
}

interface CanvasLayout {
  viewKey: string;
  nodeKey: string;
  x: number;
  y: number;
  pinned?: boolean;
  updatedAt?: string;
}

interface CircuitSwapPreview {
  ok: boolean;
  assignmentId: string;
  cascadeScope: "single" | "idea" | "workspace" | string;
  oldAssignee: Record<string, any>;
  newAssignee: Record<string, any>;
  wouldCreateCycle: boolean;
  cycleError?: string;
  affectedAssignmentIds: string[];
  affectedIdeaIds: string[];
  before: Record<string, any>;
  after: Record<string, any>;
  deltas: Record<string, any>;
}

interface CanvasNode {
  nodeKey: string;
  type: string;
  id: string;
  label: string;
  shortLabel: string;
  status: string;
  verdict?: string;
  x?: number;
  y?: number;
  degree?: number;
  pinnedPosition?: { x: number; y: number } | null;
  parentCompoundId?: string | null;
  metrics?: Record<string, number>;
  [key: string]: any;
}

interface CanvasEdge {
  id: string;
  sourceKey: string;
  targetKey: string;
  flowType?: string;
  relation?: string;
  label?: string;
  isCircuitFlow?: boolean;
  isInferred?: boolean;
  [key: string]: any;
}

interface CanvasCompound {
  id: string;
  key: string;
  label: string;
  memberKeys: string[];
  collapsed: boolean;
  count: number;
}

interface CanvasModel {
  mode: "circuit" | "constellation" | "quadrants" | "focus" | string;
  focusIdeaId: string;
  viewKey: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  compounds: CanvasCompound[];
  quadrantBounds: Record<string, any>;
  circuitVerdictByIdea: Record<string, IdeaCircuitEvaluation>;
  metrics: Record<string, number>;
  shockOverlay?: NodeShockSimulation | Record<string, any> | null;
}

interface VentureCircuitGraphApi {
  readonly KG_METRICS: Record<string, { label: string; short: string }>;
  readonly CANONICAL_STAGE_ORDER: Record<string, number>;
  readonly FLOW_TYPES: readonly string[];
  readonly VERDICT_META: Record<string, { label: string; cssClass: string; token: string }>;
  buildCanvasModel(ctx: UiContext, pat?: Record<string, any> | null, uiState?: Record<string, any> | null): CanvasModel;
  mountOrUpdate(containerEl: HTMLElement | null, model: CanvasModel, callbacks?: Record<string, any>): Record<string, any> | null;
}

declare var cytoscape: any;
declare var cytoscapeDagre: any;

// Minimal UMD / Node interop declarations for browser-first dual-mode modules (no @types/node required).
declare var module: { exports: any } | undefined;
declare var require: ((id: string) => any) | undefined;
declare var __dirname: string;
declare module "fs" {
  const fsMod: any;
  export = fsMod;
}
declare module "path" {
  const pathMod: any;
  export = pathMod;
}
