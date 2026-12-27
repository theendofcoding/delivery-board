/** A `PlanStore` over anything that can keep a few lists, such as memory or a file. */
import {
  defaultPlan,
  type ProjectPlan,
  type Member,
  type Person,
  type StoredPeriod,
  type Team,
} from '../core/model.ts'
import { defaultMember } from '../core/team.ts'
import type { PlanStore } from '../ports.ts'
import { changeOne, replaceBy } from './lists.ts'

export type Plans = {
  teams: Team[]
  /** Everyone who was ever on a team. */
  people: Person[]
  periods: StoredPeriod[]
  plans: ProjectPlan[]
}

export const createPlanStore = ({
  load,
  update,
}: {
  load: () => Promise<Plans>
  /** Rejects when `change` throws, or when nothing was kept. */
  update: (change: (now: Plans) => Partial<Plans>) => Promise<void>
}): PlanStore => {
  const updateTeam = (id: string, fields: (team: Team) => Partial<Team>) =>
    update(({ teams }) => ({ teams: changeOne(teams, (one) => one.id === id, fields) }))
  const updatePeriod = (id: string, fields: (period: StoredPeriod) => Partial<StoredPeriod>) =>
    update(({ periods }) => ({ periods: changeOne(periods, (one) => one.id === id, fields) }))
  const updatePlan = (projectId: string, fields: (plan: ProjectPlan) => Partial<ProjectPlan>) =>
    update(({ plans }) => {
      const isSame = (one: ProjectPlan) => one.projectId === projectId
      const current = plans.find(isSame) ?? defaultPlan(projectId)
      return { plans: replaceBy(plans, isSame, { ...current, ...fields(current) }) }
    })

  return {
    load,
    createTeam: (team) => update(({ teams }) => ({ teams: [...teams, team] })),
    updateTeam: (id, fields) => updateTeam(id, () => fields),
    createPeriod: (period) =>
      update(({ periods }) =>
        periods.some((one) => one.id === period.id) ? {} : { periods: [...periods, period] },
      ),
    updatePeriod: (id, fields) => updatePeriod(id, () => fields),
    addMember: (teamId, person) =>
      update(({ teams, people }) => ({
        teams: changeOne(
          teams,
          (one) => one.id === teamId,
          ({ members }) =>
            members.some(({ personId }) => personId === person.id)
              ? {}
              : { members: [...members, defaultMember(person.id)] },
        ),
        people: replaceBy(people, ({ id }) => id === person.id, person),
      })),
    saveMember: (teamId, personId, fields, place) =>
      updateTeam(teamId, ({ members }) => {
        const isSame = (one: Member) => one.personId === personId
        const current = members.find(isSame)
        const next = { ...(current ?? defaultMember(personId)), ...fields }
        return {
          members: current
            ? replaceBy(members, isSame, next)
            : members.toSpliced(place ?? members.length, 0, next),
        }
      }),
    removeMember: (teamId, personId) =>
      updateTeam(teamId, ({ members }) => ({
        members: members.filter((one) => one.personId !== personId),
      })),
    saveTurn: (periodId, turn) =>
      updatePeriod(periodId, ({ turns }) => ({
        turns: replaceBy(turns, (one) => one.from === turn.from, turn).toSorted((a, b) =>
          a.from.localeCompare(b.from),
        ),
      })),
    updatePlan: (projectId, fields) => updatePlan(projectId, () => fields),
    setWorksOn: (projectId, personId, isOn) =>
      updatePlan(projectId, ({ personIds }) => {
        const others = personIds.filter((id) => id !== personId)
        return { personIds: isOn ? [...others, personId] : others }
      }),
  }
}
