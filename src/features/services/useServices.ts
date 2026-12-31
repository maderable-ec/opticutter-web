import { useQuery } from '@tanstack/react-query'
import { useHasRole } from 'src/features/auth/useAuth'
import { createCrudHooks } from 'src/shared/hooks/createCrudHooks'
import { servicesApi } from './servicesApi'
import type {
  AdditionalService,
  AdditionalServiceListParams,
  AdditionalServicePayload,
} from './types'

const hooks = createCrudHooks<
  AdditionalService,
  AdditionalServiceListParams,
  AdditionalServicePayload,
  AdditionalServicePayload,
  string
>('services', servicesApi)

export const useServices = hooks.useList
export const useCreateService = hooks.useCreate
export const useUpdateService = hooks.useUpdate
export const useDeleteService = hooks.useDelete
export const useServicesTotal = hooks.useTotal

/** The whole catalog, retired services included (a quote may still carry one): what reads the
 * workshop codes of a despiece and prices them. undefined while it loads, and for a designer, who
 * bills nothing and may not read it. */
export const useServiceCatalog = (): AdditionalService[] | undefined => {
  const enabled = useHasRole('administrador', 'vendedor')
  // Under the same `services` family, so editing one refreshes this too.
  const { data } = useQuery({
    queryKey: ['services', 'catalog'],
    queryFn: () => servicesApi.list({ limit: 100 }),
    enabled,
  })
  return data?.items
}
