export interface CatalogApi {
  name: string;
  domain: string;
  status: string;      // normalized lowercase: production | beta | deprecated | development
  rawStatus: string;   // as found in data (dirty)
  tags: string[];
  endpoints: number;
  onboardedDate: string;
  owner: string;
  dependencies: string[];
  protocol: string;
  gateway: string | null;
}

export interface SearchFilters {
  domain?: string;
  status?: string;
  tag?: string;
  protocol?: string;
  gateway?: string; // "none" matches null/missing gateway
  text?: string;    // substring match on name
}
