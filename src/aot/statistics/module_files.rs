use crate::ir::generated::StatisticId;

/// The statistics of the files that the last lines of a build count.
pub const MODULE_STATISTICS: [StatisticId; 3] = [
    StatisticId::SourceFilesChecked,
    StatisticId::SourceFilesInferred,
    StatisticId::SourceFilesData,
];
