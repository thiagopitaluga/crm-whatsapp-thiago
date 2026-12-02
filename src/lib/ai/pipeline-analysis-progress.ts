export interface PipelineAnalysisProgress {
  enabled: boolean;
  global_paused?: boolean;
  total: number;
  analyzed: number;
  skipped: number;
  failed: number;
  pending: number;
  processing: number;
}
export function pipelineAnalysisPercentage(progress: PipelineAnalysisProgress) {
  return progress.total
    ? Math.min(
        100,
        Math.floor(
          ((progress.analyzed + progress.skipped + progress.failed) * 100) /
            progress.total
        )
      )
    : 0;
}
