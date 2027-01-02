export const next = function self() {
  return (self.count = (self.count ?? 0) + 1);
};
