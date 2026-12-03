/* eslint-disable react-refresh/only-export-components */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

import { toast } from "sonner";

import { createMockData } from "@/data/mock-data";
import { permissionsFor } from "@/domain/permissions";

import type {
  Appointment,
  AppointmentStatus,
  BookingInput,
  ClinicData,
  Organization,
  Patient,
  Slot,
  Role,
  User,
  Professional,
  Availability,
  Membership,
  MedicalResult,
  Permission,
  Specialty,
  Service,
} from "@/domain/types";

import { membershipsFor, scopeData } from "@/domain/access";

import {
  formatRut,
  normalizeRut,
  validatePatient,
  validatePassword,
  hashPassword,
  validEmail,
} from "@/domain/validation";

import { dateFromToday, toMinutes, toTime, uid } from "@/lib/utils";

import { canSetAppointmentStatus } from "@/domain/appointment-rules";

import {
  ApiError,
  AUTH_EXPIRED_EVENT,
  availabilityApi,
  appointmentApi,
  patientApi,
  firstApiErrorMessage,
  professionalApi,
  publicCenterApi,
  sanctum,
  specialtyApi,
  serviceApi,
  type AuthUser,
  type BackendAppointment,
  type BackendAvailability,
  type BackendSpecialty,
  type BackendService,
} from "@/services/http";

const DATA_KEY = "clinica_horizonte_react_v4";

const ORGANIZATION_KEY = "clinica_horizonte_organization";

const ACTIVE: AppointmentStatus[] = [
  "PENDIENTE",
  "CONFIRMADA",
  "ATENDIDA",
  "NO_SHOW",
];

/*
 * Convierte una reserva devuelta por Laravel (snake_case, ids
 * numéricos) al formato que ya espera el frontend (camelCase, ids
 * como string).
 *
 * Solo se utiliza para reservas del PACIENTE autenticado, ya que por
 * ahora es el único flujo de reservas conectado al backend real.
 */
function mapBackendAppointment(
  item: BackendAppointment,
  organizationId: string,
  user: User,
): Appointment {
  return {
    id: String(item.id),

    organizationId,

    patientId: item.patient ? String(item.patient.id) : (user.patientId ?? ""),

    professionalId: item.professional ? String(item.professional.id) : "",

    professionalName: item.professional
      ? `${item.professional.first_name} ${item.professional.last_name}`.trim()
      : undefined,

    specialtyId: item.service?.specialty
      ? String(item.service.specialty.id)
      : "",

    serviceId: item.service ? String(item.service.id) : "",

    date: item.appointment_date,

    time: item.start_time,

    end: item.end_time,

    status: item.status,

    source: item.source,

    note: item.note ?? undefined,

    overbook: item.overbook,

    createdBy: user.id,
  };
}

function mapBackendAvailability(
  item: BackendAvailability,
  organizationId: string,
): Availability {
  return {
    id: String(item.id),
    organizationId,
    professionalId: String(item.professional_id),
    // El formulario usa domingo=0 ... sábado=6; Laravel/BD usa ISO lunes=1 ... domingo=7.
    weekday: item.weekday === 7 ? 0 : item.weekday,
    start: item.start_time.slice(0, 5),
    end: item.end_time.slice(0, 5),
    active: item.is_active,
  };
}

/*
 * Especialidades y prestaciones administradas por el ADMIN del
 * centro (README_RESERVAS_DISPONIBILIDAD_BD.md). A diferencia del
 * catálogo que ve el paciente, acá se incluyen también las
 * inactivas, por eso is_active viene siempre presente en la
 * respuesta de administración.
 */
function mapBackendSpecialty(
  item: BackendSpecialty,
  organizationId: string,
): Specialty {
  return {
    id: String(item.id),
    organizationId,
    name: item.name,
    description: item.description ?? "",
    active: item.is_active,
  };
}

function mapBackendService(
  item: BackendService,
  organizationId: string,
): Service {
  return {
    id: String(item.id),
    organizationId,
    specialtyId: item.specialty ? String(item.specialty.id) : "",
    name: item.name,
    duration: item.duration_minutes,
    active: item.is_active ?? true,
    category: item.category ?? null,
    isSharedExam: item.is_shared_exam ?? false,
  };
}

function loadData(): ClinicData {
  try {
    const value =
      localStorage.getItem(DATA_KEY) ??
      localStorage.getItem("clinica_horizonte_react_v3") ??
      localStorage.getItem("clinica_horizonte_react_v2");

    if (!value) {
      return createMockData();
    }

    const old = JSON.parse(value) as ClinicData;

    const withPlatform = old.users.some((user) => user.role === "SUPER_ADMIN")
      ? old.users
      : [...old.users, createMockData().users[0]];

    const tenantUsers = withPlatform.flatMap((account) => {
      if (account.role === "SUPER_ADMIN") {
        return [account];
      }

      const memberships = membershipsFor(account);

      return memberships.map((membership, index) => ({
        ...account,

        id:
          index === 0
            ? account.id
            : `${account.id}_${membership.organizationId}`,

        role: membership.role,

        organizationIds: [membership.organizationId],

        memberships: [membership],

        patientId: membership.patientId,

        professionalId: membership.professionalId,

        permissions: permissionsFor(membership.role),
      }));
    });

    return {
      ...old,

      organizations: old.organizations.map((organization) => ({
        ...organization,
        subscription: organization.subscription ?? "ACTIVE",
      })),

      users: tenantUsers,

      resultTypes: old.resultTypes ?? [],

      results: old.results ?? [],
    };
  } catch {
    return createMockData();
  }
}

interface ClinicContextValue {
  data: ClinicData;
  availabilityLoad: { status: "loading" | "ready" | "error"; error?: string };
  reloadAvailability(): void;
  catalogLoad: { status: "loading" | "ready" | "error"; error?: string };
  reloadCatalog(): void;

  user: User | null;

  organization: Organization | null;

  authLoading: boolean;
  publicCentersLoading: boolean;

  login(
    email: string,
    password: string,
    portal?: "CENTER" | "PLATFORM",
    centerSlug?: string,
  ): Promise<boolean | 'ENROLLMENT_REQUIRED'>;

  logout(): Promise<void>;

  reset(): void;

  publicOrganizations: Organization[];

  register(
    input: Omit<Patient, "id" | "active" | "organizationId">,
    password: string,
    confirmation: string,
    centerId: string,
  ): Promise<void>;

  saveOrganization(input: Organization): void;

  saveProfessional(
    input: Omit<Professional, "id" | "organizationId">,
    id?: string,
  ): Promise<void>;

  saveCatalog(
    kind: "service" | "availability",
    input: Record<string, string>,
    id?: string,
  ): Promise<void>;

  assignAccess(
    email: string,
    name: string,
    membership: Membership,
    password?: string,
  ): Promise<void>;

  addResultType(name: string): void;

  addResult(
    input: Omit<
      MedicalResult,
      "id" | "organizationId" | "createdBy" | "status"
    >,
  ): void;

  publishResult(id: string): void;

  deleteResult(id: string): void;

  slots(
    professionalId: string,
    serviceId: string,
    date: string,
    excludeId?: string,
  ): Slot[];

  /*
   * Igual que slots(), pero consultando los horarios reales
   * (GET /api/v1/appointments/available-slots) en vez del catálogo
   * mock. Se usa en el flujo de reserva del paciente.
   */
  patientSlots(
    serviceId: string,
    professionalId: string,
    date: string,
  ): Promise<Slot[]>;

  /*
   * Profesionales reales que atienden la especialidad de una
   * prestación (GET /api/v1/services/{service}/professionals).
   */
  professionalsForService(
    serviceId: string,
  ): Promise<{ id: string; name: string }[]>;

  createAppointment(input: BookingInput): Promise<void>;

  changeStatus(id: string, status: AppointmentStatus): Promise<void>;

  reschedule(
    id: string,
    date: string,
    time: string,
    professionalId?: string,
    reassignmentReason?: string,
  ): Promise<void>;

  createPatient(input: Omit<Patient, "id" | "active" | "organizationId">): Promise<void>;

  updateProfile(
    input: Pick<Patient, "name" | "email" | "phone" | "address">,
  ): Promise<void>;
}

const ClinicContext = createContext<ClinicContextValue | null>(null);

export function ClinicProvider({ children }: { children: ReactNode }) {
  /*
   * Los datos de agenda, profesionales,
   * reservas, etc. siguen siendo mock
   * temporalmente.
   */
  const [allData, setAllData] = useState(loadData);
  const [availabilityRequest, setAvailabilityRequest] = useState<{
    organizationId: string;
    status: "loading" | "ready" | "error";
    error?: string;
  } | null>(null);
  const [availabilityReloadToken, setAvailabilityReloadToken] = useState(0);
  const [specialtyReloadToken, setSpecialtyReloadToken] = useState(0);
  const [catalogRequest, setCatalogRequest] = useState<{
    organizationId: string;
    status: "loading" | "ready" | "error";
    error?: string;
  } | null>(null);
  const reloadCatalog = useCallback(() => setSpecialtyReloadToken((token) => token + 1), []);
  const reloadAvailability = useCallback(() => {
    setAvailabilityReloadToken((token) => token + 1);
  }, []);

  /*
   * El usuario autenticado YA NO sale
   * de allData.users.
   *
   * Ahora viene desde Laravel.
   */
  const [user, setUser] = useState<User | null>(null);

  const [organizationId, setOrganizationId] = useState<string | null>(null);

  /*
   * Mientras Laravel responde /api/v1/me
   * evitamos que React redireccione antes
   * de saber si existe una sesión.
   */
  const [authLoading, setAuthLoading] = useState(true);

  useEffect(() => {
    const clearExpiredSession = () => {
      setUser(null);
      setOrganizationId(null);
      sessionStorage.removeItem(ORGANIZATION_KEY);
    };

    window.addEventListener(AUTH_EXPIRED_EVENT, clearExpiredSession);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, clearExpiredSession);
  }, []);
  const [publicCentersLoading, setPublicCentersLoading] = useState(true);
  const [publicOrganizations, setPublicOrganizations] = useState<Organization[]>([]);
  const [initialOrganizations] = useState(() => allData.organizations);
  const [publicCenterReloadToken, setPublicCenterReloadToken] = useState(0);

  useEffect(() => {
    const reload = () => setPublicCenterReloadToken((value) => value + 1);
    window.addEventListener('medsync:centers-updated', reload);
    return () => window.removeEventListener('medsync:centers-updated', reload);
  }, []);

  useEffect(() => {
    let mounted = true;
    publicCenterApi.list().then((response) => {
      if (!mounted) return;
      const centers: Organization[] = response.data.map((center) => {
        const known = initialOrganizations.find((item) => item.slug === center.slug);
        const publicDetails = { publicDescription: center.description ?? null, address: center.address ?? null, commune: center.commune ?? null, region: center.region ?? null, phone: center.phone ?? null, specialties: center.specialties ?? [] };
        return known
          ? { ...known, ...publicDetails, name: center.name, active: true }
          : { id: `center-${center.id}`, name: center.name, slug: center.slug, plan: "STARTER", subscription: "ACTIVE", active: true, ...publicDetails };
      });
      setPublicOrganizations(centers);
      setAllData((current) => ({
        ...current,
        organizations: [
          ...current.organizations,
          ...centers.filter((center) => !current.organizations.some((item) => item.slug === center.slug)),
        ],
      }));
    }).catch((error) => {
      console.error("No fue posible cargar los centros activos:", error);
    }).finally(() => {
      if (mounted) setPublicCentersLoading(false);
    });
    return () => { mounted = false; };
  }, [initialOrganizations, publicCenterReloadToken]);

  const availableOrganizations = publicOrganizations.filter(
    (item) =>
      user &&
      user.role !== "SUPER_ADMIN" &&
      membershipsFor(user).some(
        (membership) => membership.organizationId === item.id,
      ) &&
      item.active,
  );

  const organization =
    availableOrganizations.find((item) => item.id === organizationId) ?? null;

  const data = scopeData(allData, user, organization?.id);

  /*
   * Laravel y el frontend utilizan
   * estructuras de User distintas.
   *
   * Esta función transforma el usuario
   * que devuelve Laravel al formato que
   * ya espera el frontend.
   */
  const applyBackendUser = useCallback(
    (backendUser: AuthUser): User => {
      if (!backendUser.role) {
        throw new Error("La cuenta no tiene un rol asignado.");
      }

      const role: Role = backendUser.role;

      /*
       * Buscamos el centro frontend
       * utilizando el slug.
       *
       * Laravel:
       * clinica-horizonte
       *
       * Front:
       * organization con slug
       * clinica-horizonte
       */
      const center = backendUser.medical_center
        ? (publicOrganizations.find(
            (item) => item.slug === backendUser.medical_center?.slug,
          ) ?? null)
        : null;

      const patientId =
        backendUser.patient?.id != null
          ? String(backendUser.patient.id)
          : undefined;

      const professionalId =
        backendUser.professional?.id != null
          ? String(backendUser.professional.id)
          : undefined;

      const memberships: Membership[] =
        role !== "SUPER_ADMIN" && center
          ? [
              {
                organizationId: center.id,

                role,

                patientId: role === "PACIENTE" ? patientId : undefined,

                professionalId:
                  role === "PROFESIONAL" ? professionalId : undefined,
              },
            ]
          : [];

      const mappedUser: User = {
        id: String(backendUser.id),

        name: backendUser.name,

        email: backendUser.email,

        role,

        permissions: permissionsFor(role),

        organizationIds: memberships.map(
          (membership) => membership.organizationId,
        ),

        memberships,

        patientId: role === "PACIENTE" ? patientId : undefined,

        professionalId: role === "PROFESIONAL" ? professionalId : undefined,
      };

      setUser(mappedUser);

      const nextOrganizationId = center?.id ?? null;

      setOrganizationId(nextOrganizationId);

      if (nextOrganizationId) {
        sessionStorage.setItem(ORGANIZATION_KEY, nextOrganizationId);
      } else {
        sessionStorage.removeItem(ORGANIZATION_KEY);
      }

      return mappedUser;
    },
    [publicOrganizations],
  );

  /*
   * Al abrir o recargar la aplicación
   * preguntamos a Laravel si existe una
   * sesión activa.
   *
   * Esto reemplaza SESSION_KEY del mock.
   */
  useEffect(() => {
    if (publicCentersLoading) return;
    let mounted = true;

    sanctum
      .me()
      .then((response) => {
        if (!mounted) {
          return;
        }

        applyBackendUser(response.data);
      })
      .catch(() => {
        if (!mounted) {
          return;
        }

        setUser(null);

        setOrganizationId(null);

        sessionStorage.removeItem(ORGANIZATION_KEY);
      })
      .finally(() => {
        if (mounted) {
          setAuthLoading(false);
        }
      });

    return () => {
      mounted = false;
    };
  }, [applyBackendUser, publicCentersLoading]);
  useEffect(() => {
    if (authLoading || !user || !organization) {
      return;
    }

    if (user.role !== "ADMIN") {
      return;
    }

    professionalApi
      .list()
      .then((response) => {
        const realProfessionals: Professional[] = response.data.map(
          (professional) => ({
            id: String(professional.id),

            organizationId: organization.id,

            name: `${professional.first_name} ${professional.last_name}`,

            rut: professional.rut,

            email: professional.email,

            phone: professional.phone,

            specialtyIds: professional.specialty_ids.map(String),

            description: professional.description ?? "",

            active: professional.is_active,
          }),
        );

        setAllData((current) => ({
          ...current,

          /*
           * Eliminamos los profesionales mock
           * de este centro.
           *
           * Después agregamos los profesionales
           * reales obtenidos desde PostgreSQL.
           */
          professionals: [
            ...current.professionals.filter(
              (professional) => professional.organizationId !== organization.id,
            ),

            ...realProfessionals,
          ],
        }));
      })
      .catch((error) => {
        console.error("No fue posible cargar los profesionales reales:", error);
      });
  }, [authLoading, user, organization]);

  useEffect(() => {
    if (authLoading || !user || !organization || user.role !== "ADMIN") {
      return;
    }

    let cancelled = false;
    setAvailabilityRequest({ organizationId: organization.id, status: "loading" });
    availabilityApi
      .list()
      .then((response) => {
        if (cancelled) return;
        const realAvailabilities = response.data.map((item) =>
          mapBackendAvailability(item, organization.id),
        );

        setAllData((current) => ({
          ...current,
          availability: [
            ...current.availability.filter(
              (item) => item.organizationId !== organization.id,
            ),
            ...realAvailabilities,
          ],
        }));
        setAvailabilityRequest({ organizationId: organization.id, status: "ready" });
      })
      .catch((error) => {
        if (cancelled) return;
        console.error("No fue posible cargar los horarios del centro:", error);
        setAvailabilityRequest({
          organizationId: organization.id,
          status: "error",
          error: firstApiErrorMessage(error, "No fue posible cargar los horarios."),
        });
      });
    return () => { cancelled = true; };
  }, [authLoading, user, organization, availabilityReloadToken]);

  useEffect(() => {
    const reloadCatalog = () => setSpecialtyReloadToken((value) => value + 1);
    window.addEventListener("medsync:specialty-catalog-updated", reloadCatalog);
    return () => window.removeEventListener("medsync:specialty-catalog-updated", reloadCatalog);
  }, []);

  /*
   * Catálogo real de especialidades y prestaciones para el
   * administrador del centro (incluye inactivas, a diferencia del
   * catálogo que ve el paciente). saveCatalog() guarda los cambios
   * contra la misma API.
   */
  useEffect(() => {
    if (authLoading || !user || !organization || user.role !== "ADMIN") {
      return;
    }

    let cancelled = false;
    setCatalogRequest({ organizationId: organization.id, status: "loading" });
    Promise.all([specialtyApi.list(), serviceApi.list()])
      .then(([specialtiesResponse, servicesResponse]) => {
        if (cancelled) return;
        const realSpecialties = specialtiesResponse.data.map((item) =>
          mapBackendSpecialty(item, organization.id),
        );

        const realServices = servicesResponse.data.map((item) =>
          mapBackendService(item, organization.id),
        );

        setAllData((current) => ({
          ...current,

          specialties: [
            ...current.specialties.filter(
              (specialty) => specialty.organizationId !== organization.id,
            ),
            ...realSpecialties,
          ],

          services: [
            ...current.services.filter(
              (service) => service.organizationId !== organization.id,
            ),
            ...realServices,
          ],
        }));
        setCatalogRequest({ organizationId: organization.id, status: "ready" });
      })
      .catch((error) => {
        if (cancelled) return;
        setCatalogRequest({ organizationId: organization.id, status: "error", error: firstApiErrorMessage(error, "No fue posible cargar especialidades y prestaciones.") });
        console.error("No fue posible cargar el catálogo del centro:", error);
        toast.error(
          firstApiErrorMessage(
            error,
            "No fue posible cargar especialidades y prestaciones.",
          ),
        );
      });
    return () => { cancelled = true; };
  }, [authLoading, user, organization, specialtyReloadToken]);

  /*
   * Catálogo real de especialidades y prestaciones para el paciente.
   *
   * Reemplaza el catálogo mock de este centro por el que devuelve
   * Laravel (README_RESERVAS_DISPONIBILIDAD_BD.md). La administración
   * de especialidades y prestaciones sigue en estado local. Los
   * horarios del administrador se cargan y guardan por API en otro efecto.
   */
  useEffect(() => {
    if (authLoading || !user || !organization || user.role !== "PACIENTE") {
      return;
    }

    appointmentApi
      .services()
      .then((response) => {
        const specialties = new Map<string, ClinicData["specialties"][number]>();

        const services: ClinicData["services"] = response.data.map((item) => {
          if (item.specialty) {
            specialties.set(String(item.specialty.id), {
              id: String(item.specialty.id),
              organizationId: organization.id,
              name: item.specialty.name,
              description: "",
              active: true,
            });
          }

          return {
            id: String(item.id),
            organizationId: organization.id,
            specialtyId: item.specialty ? String(item.specialty.id) : "",
            name: item.name,
            duration: item.duration_minutes,
            active: true,
          };
        });

        setAllData((current) => ({
          ...current,

          specialties: [
            ...current.specialties.filter(
              (specialty) => specialty.organizationId !== organization.id,
            ),
            ...Array.from(specialties.values()),
          ],

          services: [
            ...current.services.filter(
              (service) => service.organizationId !== organization.id,
            ),
            ...services,
          ],
        }));
      })
      .catch((error) => {
        console.error("No fue posible cargar el catálogo real de reservas:", error);
      });
  }, [authLoading, user, organization]);

  /*
   * "Mis Reservas" real del paciente autenticado
   * (GET /api/v1/appointments/my).
   *
   * createAppointment/reschedule/changeStatus actualizan esta misma
   * lista directamente al recibir la respuesta de Laravel, por lo que
   * este efecto solo necesita ejecutarse al iniciar sesión.
   */
  useEffect(() => {
    if (authLoading || !user || !organization || user.role !== "PACIENTE") {
      return;
    }

    appointmentApi
      .my()
      .then((response) => {
        const appointments = response.data.map((item) =>
          mapBackendAppointment(item, organization.id, user),
        );

        /*
         * GET /api/v1/professionals solo lo puede consultar un ADMIN,
         * así que un paciente no puede sincronizar el roster completo
         * de profesionales. En vez de eso, agregamos aquí los
         * profesionales reales que aparecen en sus propias reservas,
         * para que AppointmentTable pueda mostrar su nombre.
         */
        const professionalStubs: Professional[] = [];
        const patientStubs: Patient[] = [];

        response.data.forEach((item) => {
          if (item.patient) {
            const id = String(item.patient.id);

            if (!patientStubs.some((patient) => patient.id === id)) {
              patientStubs.push({
                id,
                organizationId: organization.id,
                name: `${item.patient.first_name} ${item.patient.last_name}`,
                rut: "",
                email: "",
                phone: "",
                birthDate: "",
                address: "",
                consent: true,
                active: true,
              });
            }
          }

          if (!item.professional) {
            return;
          }

          const id = String(item.professional.id);

          if (professionalStubs.some((professional) => professional.id === id)) {
            return;
          }

          professionalStubs.push({
            id,
            organizationId: organization.id,
            name: `${item.professional.first_name} ${item.professional.last_name}`,
            rut: "",
            email: "",
            phone: "",
            specialtyIds: [],
            description: "",
            active: true,
          });
        });

        setAllData((current) => ({
          ...current,

          appointments: [
            ...current.appointments.filter(
              (appointment) =>
                !(
                  appointment.organizationId === organization.id &&
                  appointment.patientId === user.patientId
                ),
            ),
            ...appointments,
          ],

          patients: [
            ...current.patients.filter(
              (patient) =>
                !patientStubs.some((stub) => stub.id === patient.id),
            ),
            ...patientStubs,
          ],

          professionals: [
            ...current.professionals,
            ...professionalStubs.filter(
              (stub) =>
                !current.professionals.some(
                  (professional) => professional.id === stub.id,
                ),
            ),
          ],
        }));
      })
      .catch((error) => {
        console.error("No fue posible cargar tus reservas:", error);
      });
  }, [authLoading, user, organization]);

  /*
   * Recepción consulta la agenda del centro y el profesional solo sus propias
   * citas. El backend aplica el alcance por rol antes de devolver los datos.
   */
  useEffect(() => {
    if (
      authLoading ||
      !user ||
      !organization ||
      !["RECEPCIONISTA", "PROFESIONAL"].includes(user.role)
    ) {
      return;
    }

    appointmentApi
      .list()
      .then((response) => {
        const specialties = new Map<string, ClinicData["specialties"][number]>();
        const services = new Map<string, ClinicData["services"][number]>();
        const patients = new Map<string, Patient>();
        const professionals = new Map<string, Professional>();

        const appointments = response.data.map((item) => {
          if (item.service?.specialty) {
            specialties.set(String(item.service.specialty.id), {
              id: String(item.service.specialty.id),
              organizationId: organization.id,
              name: item.service.specialty.name,
              description: "",
              active: true,
            });
          }

          if (item.service) {
            services.set(String(item.service.id), {
              id: String(item.service.id),
              organizationId: organization.id,
              specialtyId: item.service.specialty ? String(item.service.specialty.id) : "",
              name: item.service.name,
              duration: item.service.duration_minutes,
              active: true,
            });
          }

          if (item.patient) {
            const id = String(item.patient.id);
            patients.set(id, {
              id,
              organizationId: organization.id,
              name: `${item.patient.first_name} ${item.patient.last_name}`,
              rut: "",
              email: "",
              phone: "",
              birthDate: "",
              address: "",
              consent: true,
              active: true,
            });
          }

          if (item.professional) {
            const id = String(item.professional.id);
            professionals.set(id, {
              id,
              organizationId: organization.id,
              name: `${item.professional.first_name} ${item.professional.last_name}`,
              rut: "",
              email: "",
              phone: "",
              specialtyIds: item.service?.specialty ? [String(item.service.specialty.id)] : [],
              description: "",
              active: true,
            });
          }

          return mapBackendAppointment(item, organization.id, user);
        });

        setAllData((current) => {
          const mergeById = <T extends { id: string }>(
            existing: T[],
            incoming: Iterable<T>,
          ) => {
            const next = [...incoming];
            const nextIds = new Set(next.map((item) => item.id));

            return [...existing.filter((item) => !nextIds.has(item.id)), ...next];
          };

          return {
            ...current,
            // La agenda de recepción es operacional: no mezclamos las horas
            // demo con las citas de PostgreSQL. Una respuesta vacía significa
            // correctamente que aún no hay reservas reales en el centro.
            appointments: [
              ...current.appointments.filter(
                (appointment) => appointment.organizationId !== organization.id,
              ),
              ...appointments,
            ],
            specialties: mergeById(current.specialties, specialties.values()),
            services: mergeById(current.services, services.values()),
            patients: mergeById(current.patients, patients.values()),
            professionals: mergeById(current.professionals, professionals.values()),
          };
        });
      })
      .catch((error) => {
        console.error("No fue posible cargar la agenda real:", error);
      });
  }, [authLoading, user, organization]);

  const commit = useCallback(
    (updater: (current: ClinicData) => ClinicData) => {
      const next = updater(allData);

      try {
        localStorage.setItem(DATA_KEY, JSON.stringify(next));
      } catch {
        throw new Error(
          "No hay espacio en el navegador. Usa un documento más pequeño.",
        );
      }

      setAllData(next);
    },
    [allData],
  );

  const requirePermission = (permission: Permission) => {
    if (
      !user ||
      !organization ||
      user.role === "SUPER_ADMIN" ||
      !user.permissions.includes(permission)
    ) {
      throw new Error(
        "No tienes permiso para realizar esta acción en este centro.",
      );
    }
  };

  /*
   * LOGIN REAL
   *
   * Ya no busca el correo en
   * allData.users.
   *
   * Ahora llama directamente a Laravel.
   */
  const login = async (
    email: string,
    password: string,
    portal: "CENTER" | "PLATFORM" = "CENTER",
    centerSlug?: string,
  ) => {
    try {
      const response = await sanctum.login(
        email,
        password,
        portal === "CENTER" ? centerSlug : undefined,
      );

      const backendUser = response.data;

      /*
       * Un usuario debe tener un rol.
       */
      if (!backendUser.role) {
        await sanctum.logout();

        return false;
      }

      const isSuperAdmin = backendUser.role === "SUPER_ADMIN";

      /*
       * Si intentan usar el portal
       * SUPER_ADMIN con una cuenta de
       * centro, rechazamos el acceso.
       */
      if (portal === "PLATFORM" && !isSuperAdmin) {
        await sanctum.logout();

        return false;
      }

      /*
       * Un SUPER_ADMIN tampoco debe
       * entrar por el portal del centro.
       */
      if (portal === "CENTER" && isSuperAdmin) {
        await sanctum.logout();

        return false;
      }

      /*
       * Para cuentas de centro
       * comprobamos que el centro de
       * Laravel sea el mismo centro de
       * la URL.
       */
      if (portal === "CENTER") {
        if (!centerSlug) {
          await sanctum.logout();

          return false;
        }

        if (backendUser.medical_center?.slug !== centerSlug) {
          await sanctum.logout();

          return false;
        }
      }

      /*
       * Guardamos en React el usuario
       * REAL devuelto por Laravel.
       */
      applyBackendUser(backendUser);

      setAuthLoading(false);

      return true;
    } catch (error) {
      console.error("Error en login de Laravel:", error);

      if (error instanceof ApiError && error.status === 409 && error.code === 'CENTER_ENROLLMENT_REQUIRED') {
        return 'ENROLLMENT_REQUIRED' as const;
      }

      return false;
    }
  };

  /*
   * LOGOUT REAL
   *
   * Laravel destruye la sesión y luego
   * React limpia su usuario local.
   */
  const logout = useCallback(async () => {
    try {
      await sanctum.logout();
    } catch (error) {
      console.warn("No fue posible cerrar la sesión en Laravel:", error);
    } finally {
      setUser(null);

      setOrganizationId(null);

      sessionStorage.removeItem(ORGANIZATION_KEY);
    }
  }, []);

  /*
   * Esto sigue sirviendo solamente
   * para los datos DEMO de módulos que
   * todavía usan mock.
   */
  const reset = () => {
    const next = createMockData();

    localStorage.setItem(DATA_KEY, JSON.stringify(next));

    setAllData(next);

    void logout();

    toast.success("Datos demo restablecidos");
  };

  const slots = (
    professionalId: string,
    serviceId: string,
    date: string,
    excludeId?: string,
  ) => {
    const service = data.services.find((item) => item.id === serviceId);

    if (!service || !date) {
      return [];
    }

    const day = new Date(`${date}T12:00`).getDay();

    return data.availability
      .filter(
        (rule) =>
          rule.active &&
          rule.professionalId === professionalId &&
          rule.weekday === day,
      )
      .flatMap((rule) => {
        const result: Slot[] = [];

        for (
          let start = toMinutes(rule.start);
          start + service.duration <= toMinutes(rule.end);
          start += service.duration
        ) {
          const time = toTime(start);

          const end = toTime(start + service.duration);

          if (
            date === dateFromToday() &&
            new Date(`${date}T${time}:00`) <= new Date()
          ) {
            continue;
          }

          const conflict = allData.appointments.some(
            (appointment) =>
              appointment.organizationId === organization?.id &&
              appointment.id !== excludeId &&
              appointment.professionalId === professionalId &&
              appointment.date === date &&
              ACTIVE.includes(appointment.status) &&
              !appointment.overbook &&
              start < toMinutes(appointment.end) &&
              toMinutes(appointment.time) < start + service.duration,
          );

          if (!conflict) {
            result.push({
              time,
              end,
            });
          }
        }

        return result;
      });
  };

  /*
   * Horarios reales disponibles para una prestación y profesional
   * (GET /api/v1/appointments/available-slots). Laravel ya descarta
   * los bloques ocupados y los horarios pasados.
   */
  const patientSlots = useCallback(
    async (
      serviceId: string,
      professionalId: string,
      date: string,
    ): Promise<Slot[]> => {
      if (!serviceId || !professionalId || !date) {
        return [];
      }

      try {
        const response = await appointmentApi.availableSlots(
          Number(serviceId),
          Number(professionalId),
          date,
        );

        const duration = response.data.duration_minutes;

        return response.data.slots.map((time) => ({
          time,
          end: toTime(toMinutes(time) + duration),
        }));
      } catch (error) {
        console.error("No fue posible obtener los horarios disponibles:", error);

        return [];
      }
    },
    [],
  );

  /*
   * Profesionales reales que atienden la especialidad de una
   * prestación (GET /api/v1/services/{service}/professionals).
   */
  const professionalsForService = useCallback(
    async (serviceId: string): Promise<{ id: string; name: string }[]> => {
      if (!serviceId) {
        return [];
      }

      try {
        const response = await appointmentApi.professionalsForService(
          Number(serviceId),
        );

        return response.data.map((professional) => ({
          id: String(professional.id),
          name: `${professional.first_name} ${professional.last_name}`,
        }));
      } catch (error) {
        console.error("No fue posible obtener los profesionales:", error);

        return [];
      }
    },
    [],
  );

  const createAppointment = async (input: BookingInput) => {
    // Paciente y recepción crean reservas persistidas en Laravel.
    if (user?.role === "PACIENTE" || user?.role === "RECEPCIONISTA") {
      if (!organization) {
        return;
      }

      try {
        const response = await appointmentApi.create({
          service_id: Number(input.serviceId),
          professional_id: Number(input.professionalId),
          appointment_date: input.date,
          start_time: input.time,
          patient_id: input.patientId ? Number(input.patientId) : undefined,
        });

        const mapped = mapBackendAppointment(
          response.data,
          organization.id,
          user,
        );

        const createdPatient = response.data.patient
          ? {
              id: String(response.data.patient.id),
              organizationId: organization.id,
              name: `${response.data.patient.first_name} ${response.data.patient.last_name}`,
              rut: "",
              email: "",
              phone: "",
              birthDate: "",
              address: "",
              consent: true,
              active: true,
            }
          : null;

        const createdProfessional = response.data.professional
          ? {
              id: String(response.data.professional.id),
              organizationId: organization.id,
              name: `${response.data.professional.first_name} ${response.data.professional.last_name}`,
              rut: "",
              email: "",
              phone: "",
              specialtyIds: response.data.service?.specialty
                ? [String(response.data.service.specialty.id)]
                : [],
              description: "",
              active: true,
            }
          : null;

        setAllData((current) => ({
          ...current,
          appointments: [...current.appointments, mapped],
          patients: createdPatient
            ? [
                ...current.patients.filter(
                  (patient) => patient.id !== createdPatient.id,
                ),
                createdPatient,
              ]
            : current.patients,
          professionals: createdProfessional
            ? [
                ...current.professionals.filter(
                  (professional) => professional.id !== createdProfessional.id,
                ),
                createdProfessional,
              ]
            : current.professionals,
        }));

        toast.success("Reserva creada correctamente");
      } catch (error) {
        throw new Error(
          firstApiErrorMessage(error, "No fue posible crear la reserva."),
        );
      }

      return;
    }

    requirePermission("appointments.create");

    if (!user || !organization) {
      return;
    }

    const service = data.services.find((item) => item.id === input.serviceId);

    const patientId = input.patientId;

    if (
      !service ||
      !patientId ||
      !data.patients.some(
        (patient) => patient.id === patientId && patient.active,
      ) ||
      !data.professionals.some(
        (professional) =>
          professional.id === input.professionalId &&
          professional.active &&
          professional.specialtyIds.includes(input.specialtyId),
      ) ||
      service.specialtyId !== input.specialtyId
    ) {
      throw new Error(
        "Selecciona paciente, profesional y prestación del centro.",
      );
    }

    if (
      input.date < dateFromToday() ||
      !slots(input.professionalId, input.serviceId, input.date).some(
        (slot) => slot.time === input.time,
      )
    ) {
      throw new Error("El horario ya no está disponible.");
    }

    if (input.overbook) {
      throw new Error("No puedes crear sobreturnos.");
    }

    commit((current) => {
      const appointment = {
        ...input,

        id: uid("a"),

        organizationId: organization.id,

        patientId,

        end: toTime(toMinutes(input.time) + service.duration),

        status: "PENDIENTE" as const,

        source: "RECEPCION" as const,

        overbook: !!input.overbook,

        createdBy: user.id,
      };

      return {
        ...current,

        appointments: [...current.appointments, appointment],

        history: [
          ...current.history,

          {
            id: uid("h"),

            appointmentId: appointment.id,

            type: "CREACION",

            to: "PENDIENTE",

            newDate: `${input.date} ${input.time}`,

            userId: user.id,

            at: new Date().toISOString(),
          },
        ],
      };
    });

    toast.success("Reserva creada correctamente");
  };

  const changeStatus = async (id: string, status: AppointmentStatus) => {
    /*
     * El paciente solo puede cancelar, y lo hace contra el backend
     * real (PATCH /api/v1/appointments/{id}/cancel). Laravel vuelve a
     * validar la ventana de 24 horas y el estado actual de la cita.
     */
    if (user?.role === "PACIENTE") {
      if (status !== "CANCELADA") {
        throw new Error("No puedes realizar este cambio de estado.");
      }

      if (!organization) {
        return;
      }

      try {
        const response = await appointmentApi.cancel(Number(id));

        const mapped = mapBackendAppointment(
          response.data,
          organization.id,
          user,
        );

        setAllData((current) => ({
          ...current,
          appointments: current.appointments.map((item) =>
            item.id === id ? mapped : item,
          ),
        }));

        toast.success("Reserva cancelada");
      } catch (error) {
        throw new Error(
          firstApiErrorMessage(error, "No fue posible cancelar la reserva."),
        );
      }

      return;
    }

    requirePermission("appointments.update");

    const target = data.appointments.find(
      (appointment) => appointment.id === id,
    );

    if (
      !target ||
      ["CANCELADA", "ATENDIDA"].includes(target.status) ||
      (user?.role === "PROFESIONAL" &&
        !["ATENDIDA", "NO_SHOW"].includes(status))
    ) {
      throw new Error("No puedes realizar este cambio de estado.");
    }

    if (!canSetAppointmentStatus(target, status)) {
      throw new Error(
        status === "NO_SHOW"
          ? "Solo puedes marcar inasistencia después de la hora de término."
          : "Solo puedes marcar una cita como atendida desde su hora de inicio.",
      );
    }

    if (!user || !organization) {
      return;
    }

    if (user.role === "RECEPCIONISTA" || user.role === "PROFESIONAL") {
      try {
        const response = await appointmentApi.updateStatus(Number(id), {
          status,
        });

        const mapped = mapBackendAppointment(
          response.data,
          organization.id,
          user,
        );

        setAllData((current) => ({
          ...current,
          appointments: current.appointments.map((item) =>
            item.id === id ? mapped : item,
          ),
        }));

        toast.success("Estado de la cita actualizado");
      } catch (error) {
        throw new Error(
          firstApiErrorMessage(
            error,
            "No fue posible actualizar el estado de la cita.",
          ),
        );
      }

      return;
    }

    commit((current) => {
      const appointment = current.appointments.find(
        (item) => item.id === id && item.organizationId === organization.id,
      );

      if (!appointment) {
        return current;
      }

      return {
        ...current,

        appointments: current.appointments.map((item) =>
          item.id === id
            ? {
                ...item,
                status,
              }
            : item,
        ),

        history: [
          ...current.history,

          {
            id: uid("h"),

            appointmentId: id,

            type: status === "CANCELADA" ? "CANCELACION" : "CAMBIO_ESTADO",

            from: appointment.status,

            to: status,

            userId: user.id,

            at: new Date().toISOString(),
          },
        ],
      };
    });

    toast.success("Estado de la cita actualizado");
  };

  const reschedule = async (
    id: string,
    date: string,
    time: string,
    professionalId?: string,
    reassignmentReason?: string,
  ) => {
    /*
     * Reprogramación real del paciente
     * (PATCH /api/v1/appointments/{id}/reschedule). Laravel vuelve a
     * validar disponibilidad, solapamiento y la ventana de 24 horas.
     */
    if (user?.role === "PACIENTE") {
      if (!organization) {
        return;
      }

      try {
        const response = await appointmentApi.reschedule(Number(id), {
          appointment_date: date,
          start_time: time,
        });

        const mapped = mapBackendAppointment(
          response.data,
          organization.id,
          user,
        );

        setAllData((current) => ({
          ...current,
          appointments: current.appointments.map((item) =>
            item.id === id ? mapped : item,
          ),
        }));

        toast.success("Cita reprogramada");
      } catch (error) {
        throw new Error(
          firstApiErrorMessage(error, "No fue posible reprogramar la reserva."),
        );
      }

      return;
    }

    if (user?.role === "RECEPCIONISTA") {
      if (!organization || !professionalId) {
        throw new Error("No hay un centro o profesional seleccionado.");
      }

      try {
        const response = await appointmentApi.reschedule(Number(id), {
          professional_id: Number(professionalId),
          reassignment_reason: reassignmentReason?.trim() || undefined,
          appointment_date: date,
          start_time: time,
        });

        const mapped = mapBackendAppointment(response.data, organization.id, user);

        setAllData((current) => ({
          ...current,
          appointments: current.appointments.map((item) =>
            item.id === id
              ? { ...mapped, patientId: item.patientId }
              : item,
          ),
        }));

        toast.success("Cita reprogramada");
      } catch (error) {
        throw new Error(
          firstApiErrorMessage(error, "No fue posible reprogramar la reserva."),
        );
      }

      return;
    }

    requirePermission("appointments.update");

    const target = data.appointments.find(
      (appointment) => appointment.id === id,
    );

    const nextProfessionalId = professionalId ?? target?.professionalId;
    const isReassignment = nextProfessionalId !== target?.professionalId;

    if (
      !target ||
      ["CANCELADA", "ATENDIDA"].includes(target.status) ||
      user?.role === "PROFESIONAL" ||
      date < dateFromToday() ||
      !nextProfessionalId ||
      !data.professionals.some(
        (professional) =>
          professional.id === nextProfessionalId &&
          professional.active &&
          professional.specialtyIds.includes(target.specialtyId),
      ) ||
      !slots(nextProfessionalId, target.serviceId, date, id).some(
        (slot) => slot.time === time,
      )
    ) {
      throw new Error(
        "La reprogramación no está permitida o el horario no está disponible.",
      );
    }

    if (isReassignment && !reassignmentReason?.trim()) {
      throw new Error("Indica el motivo de la reasignación.");
    }

    if (!user || !organization) {
      return;
    }

    commit((current) => {
      const appointment = current.appointments.find(
        (item) => item.id === id && item.organizationId === organization.id,
      );

      const service = current.services.find(
        (item) => item.id === appointment?.serviceId,
      );

      if (!appointment || !service) {
        return current;
      }

      return {
        ...current,

        appointments: current.appointments.map((item) =>
          item.id === id
            ? {
                ...item,

                professionalId: nextProfessionalId,

                date,

                time,

                end: toTime(toMinutes(time) + service.duration),

                status: "PENDIENTE",
              }
            : item,
        ),

        history: [
          ...current.history,

          {
            id: uid("h"),

            appointmentId: id,

                type: isReassignment ? "REASIGNACION" : "REPROGRAMACION",

            to: "PENDIENTE",

            oldDate: `${appointment.date} ${appointment.time}`,

                newDate: `${date} ${time}`,

                oldProfessionalId: appointment.professionalId,

                newProfessionalId: nextProfessionalId,

                reason: isReassignment
                  ? reassignmentReason?.trim()
                  : undefined,

            userId: user.id,

            at: new Date().toISOString(),
          },
        ],
      };
    });

    toast.success("Cita reprogramada");
  };

  const createPatient = async (
    input: Omit<Patient, "id" | "active" | "organizationId">,
  ) => {
    requirePermission("patients.manage");
    validatePatient(input);
    if (!input.consent) {
      throw new Error("Confirma el consentimiento del paciente.");
    }
    const parts = input.name.trim().split(/\s+/);
    await patientApi.create({
      first_name: parts.shift() ?? "",
      last_name: parts.join(" "),
      rut: input.rut,
      birth_date: input.birthDate,
      email: input.email,
      phone: input.phone,
      health_insurance: input.healthInsurance ?? "",
      medical_insurance: input.medicalInsurance,
      address: input.address,
      consent: input.consent,
    });
    toast.success("Ficha registrada. El acceso se gestiona por separado.");
  };

  const updateProfile = async (
    input: Pick<Patient, "name" | "email" | "phone" | "address">,
  ) => {
    if (!user?.patientId) {
      throw new Error("No existe una ficha de paciente activa.");
    }
    if (input.email.trim().toLowerCase() !== user.email.toLowerCase()) {
      throw new Error("El correo de acceso no se puede modificar desde la ficha.");
    }
    const parts = input.name.trim().split(/\s+/);
    await patientApi.update(Number(user.patientId), {
      first_name: parts.shift() ?? "",
      last_name: parts.join(" "),
      phone: input.phone,
      address: input.address,
    });
    toast.success("Datos actualizados");
  };

  /*
   * Este register antiguo se mantiene
   * temporalmente porque ClinicProvider
   * todavía tiene funcionalidades mock.
   *
   * IMPORTANTE:
   * RegisterPage YA NO LLAMA A ESTA
   * FUNCIÓN.
   *
   * Crear cuenta utiliza directamente
   * sanctum.register().
   */
  const register: ClinicContextValue["register"] = async (
    input,
    password,
    confirmation,
    centerId,
  ) => {
    validatePatient(input);

    validatePassword(password, confirmation);

    if (!input.consent) {
      throw new Error(
        "Debes aceptar el tratamiento de los datos para crear tu cuenta.",
      );
    }

    if (
      !publicOrganizations.some((organization) => organization.id === centerId)
    ) {
      throw new Error("Selecciona un centro disponible.");
    }

    const email = input.email.trim().toLowerCase();

    if (
      allData.users.some(
        (mockUser) =>
          mockUser.email.toLowerCase() === email &&
          membershipsFor(mockUser).some(
            (membership) => membership.organizationId === centerId,
          ),
      )
    ) {
      throw new Error(
        "El correo ya tiene una cuenta en este centro. Ingresa con ella.",
      );
    }

    const patientByRut = allData.patients.find(
      (patient) =>
        patient.organizationId === centerId &&
        normalizeRut(patient.rut) === normalizeRut(input.rut),
    );

    const patientByEmail = allData.patients.find(
      (patient) =>
        patient.organizationId === centerId &&
        patient.email.toLowerCase() === email,
    );

    if (
      (patientByRut || patientByEmail) &&
      (!patientByRut || patientByRut.id !== patientByEmail?.id)
    ) {
      throw new Error(
        "El RUT o correo ya está asociado a otra ficha del centro. Contacta a recepción para corregir tus datos.",
      );
    }

    const salt = crypto.randomUUID();

    const passwordHash = await hashPassword(password, salt);

    const patient: Patient = patientByRut ?? {
      ...input,

      name: input.name.trim(),

      email,

      rut: formatRut(input.rut),

      id: uid("c"),

      organizationId: centerId,

      active: true,
    };

    const newUser: User = {
      id: uid("u"),

      name: patient.name,

      email,

      role: "PACIENTE",

      patientId: patient.id,

      organizationIds: [centerId],

      permissions: permissionsFor("PACIENTE"),

      memberships: [
        {
          organizationId: centerId,

          role: "PACIENTE",

          patientId: patient.id,
        },
      ],

      passwordSalt: salt,

      passwordHash,
    };

    commit((current) => ({
      ...current,

      patients: patientByRut
        ? current.patients
        : [...current.patients, patient],

      users: [...current.users, newUser],
    }));
  };

  const saveOrganization = (input: Organization) => {
    if (user?.role !== "SUPER_ADMIN") {
      throw new Error(
        "Solo la administración de plataforma puede gestionar centros.",
      );
    }

    if (
      input.name.trim().length < 3 ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input.slug)
    ) {
      throw new Error(
        "Revisa nombre y dirección del centro (letras minúsculas, números y guiones).",
      );
    }

    if (
      allData.organizations.some(
        (organization) =>
          organization.id !== input.id && organization.slug === input.slug,
      )
    ) {
      throw new Error("La dirección del centro ya existe.");
    }

    commit((current) => ({
      ...current,

      organizations: current.organizations.some(
        (organization) => organization.id === input.id,
      )
        ? current.organizations.map((organization) =>
            organization.id === input.id ? input : organization,
          )
        : [
            ...current.organizations,
            {
              ...input,
              id: uid("org"),
            },
          ],
    }));

    toast.success("Centro actualizado");
  };

  const saveProfessional: ClinicContextValue["saveProfessional"] = async (
    input,
    id,
  ) => {
    requirePermission("catalog.manage");

    if (!organization) {
      throw new Error("No hay un centro médico seleccionado.");
    }

    /*
     * El frontend maneja:
     *
     * name = "Camila Rojas"
     *
     * pero PostgreSQL tiene:
     *
     * first_name
     * last_name
     */
    const nameParts = input.name.trim().split(/\s+/);

    if (nameParts.length < 2) {
      throw new Error("Ingresa nombre y apellido del profesional.");
    }

    const firstName = nameParts.shift() ?? "";

    const lastName = nameParts.join(" ");

    /*
     * ESTA PARTE GUARDA REALMENTE
     * EN POSTGRESQL.
     */
    const payload = {
      first_name: firstName,
      last_name: lastName,
      rut: input.rut,
      email: input.email.trim().toLowerCase(),
      phone: input.phone,
      is_active: input.active,
      specialty_ids: input.specialtyIds.map(Number),
      description: input.description.trim() || null,
    };
    const response = id
      ? await professionalApi.update(Number(id), {
          first_name: firstName,
          last_name: lastName,
          email: payload.email,
          phone: payload.phone,
          is_active: payload.is_active,
          specialty_ids: payload.specialty_ids,
          description: payload.description,
        })
      : await professionalApi.create(payload);

    const created = response.data;

    /*
     * Convertimos la respuesta
     * de Laravel al formato que
     * usa actualmente el frontend.
     */
    const professional: Professional = {
      id: String(created.id),

      organizationId: organization.id,

      name: `${created.first_name} ${created.last_name}`,

      rut: created.rut,

      email: created.email,

      phone: created.phone,

      specialtyIds: created.specialty_ids.map(String),

      description: created.description ?? "",

      active: created.is_active,
    };

    /*
     * Esto actualiza la pantalla.
     *
     * El profesional YA fue guardado
     * en PostgreSQL arriba.
     */
    commit((current) => ({
      ...current,

      professionals: [
        ...current.professionals.filter((item) => item.id !== professional.id),

        professional,
      ],
    }));

    toast.success(id ? "Ficha del profesional actualizada." : "Profesional registrado en la base de datos.");
  };

  const saveCatalog: ClinicContextValue["saveCatalog"] = async (kind, input, id) => {
    requirePermission("catalog.manage");

    if (user?.role !== "ADMIN") {
      throw new Error(
        "Solo el administrador del centro puede gestionar esta configuración.",
      );
    }

    if (!organization) {
      throw new Error("No hay un centro médico seleccionado.");
    }

    if (kind === "availability") {
      if (
        !data.professionals.some(
          (professional) => professional.id === input.professionalId,
        ) ||
        !/^[0-6]$/.test(input.weekday) ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.start) ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.end) ||
        input.start >= input.end
      ) {
        throw new Error("Revisa profesional, día y horas de inicio y término.");
      }

      if (
        id &&
        !data.availability.some((availability) => availability.id === id)
      ) {
        throw new Error("Horario fuera del centro.");
      }

      const isActive = input.active !== "false";
      const hasOverlap = data.availability.some(
        (availability) =>
          availability.id !== id &&
          availability.active &&
          isActive &&
          availability.professionalId === input.professionalId &&
          availability.weekday === Number(input.weekday) &&
          input.start < availability.end &&
          availability.start < input.end,
      );

      if (hasOverlap) {
        throw new Error("Este horario se superpone con otro del profesional.");
      }

      const payload = {
        professional_id: Number(input.professionalId),
        // La base usa ISO 1..7; el selector conserva domingo=0..sábado=6.
        weekday: Number(input.weekday) === 0 ? 7 : Number(input.weekday),
        start_time: input.start,
        end_time: input.end,
        is_active: isActive,
      };

      const response = await (
        id
          ? availabilityApi.update(Number(id), payload)
          : availabilityApi.create(payload)
      ).catch((error: unknown) => {
        throw new Error(
          firstApiErrorMessage(error, "No fue posible guardar el horario."),
        );
      });

      const item = mapBackendAvailability(response.data, organization.id);
      commit((current) => ({
        ...current,
        availability: id
          ? current.availability.map((availability) =>
              availability.id === id ? item : availability,
            )
          : [...current.availability, item],
      }));

      toast.success(id ? "Horario actualizado en el centro." : "Horario guardado en el centro.");
      return;
    }

    if (kind === "service") {
      if (catalogRequest?.organizationId !== organization.id || catalogRequest.status !== "ready") {
        throw new Error("Espera a que cargue el catálogo real del centro antes de guardar la prestación.");
      }
      if (
        !input.name?.trim() ||
        !['CONSULTATION', 'EXAM', 'DIAGNOSIS'].includes(input.category ?? '') ||
        !data.specialties.some(
          (specialty) => specialty.id === input.specialtyId && specialty.active,
        ) ||
        !Number.isInteger(Number(input.duration)) ||
        Number(input.duration) < 5 ||
        Number(input.duration) > 480
      ) {
        throw new Error(
          "Revisa nombre, categoría, especialidad y duración (5 a 480 minutos).",
        );
      }

      if (id && !data.services.some((service) => service.id === id)) {
        throw new Error("Prestación fuera del centro.");
      }

      const payload = {
        specialty_id: Number(input.specialtyId),
        category: input.category as 'CONSULTATION' | 'EXAM' | 'DIAGNOSIS',
        is_shared_exam: input.isSharedExam === 'true',
        name: input.name.trim(),
        duration_minutes: Number(input.duration),
        is_active: input.active !== "false",
      };

      const response = await (
        id ? serviceApi.update(Number(id), payload) : serviceApi.create(payload)
      ).catch((error: unknown) => {
        throw new Error(
          firstApiErrorMessage(error, "No fue posible guardar la prestación."),
        );
      });

      const item = mapBackendService(response.data, organization.id);

      commit((current) => ({
        ...current,
        services: id
          ? current.services.map((service) =>
              service.id === id ? item : service,
            )
          : [...current.services, item],
      }));

      toast.success(id ? "Prestación actualizada." : "Prestación creada.");
      return;
    }
  };

  const assignAccess: ClinicContextValue["assignAccess"] = async (
    emailValue,
    name,
    membership,
    password,
  ) => {
    const platform = user?.role === "SUPER_ADMIN";

    if (!platform) {
      requirePermission("users.manage");
    }

    if (
      !allData.organizations.some(
        (organization) => organization.id === membership.organizationId,
      ) ||
      (platform
        ? membership.role !== "ADMIN"
        : membership.organizationId !== organization?.id)
    ) {
      throw new Error("El acceso solicitado no está permitido.");
    }

    const email = emailValue.trim().toLowerCase();

    if (!validEmail(email) || name.trim().length < 3) {
      throw new Error("Revisa nombre y correo.");
    }

    const existing = allData.users.find(
      (mockUser) =>
        mockUser.email.toLowerCase() === email &&
        membershipsFor(mockUser).some(
          (existingMembership) =>
            existingMembership.organizationId === membership.organizationId,
        ),
    );

    if (existing?.role === "SUPER_ADMIN") {
      throw new Error("La cuenta de plataforma no puede operar en centros.");
    }

    if (
      existing &&
      membership.role !== "ADMIN" &&
      membershipsFor(existing).some(
        (existingMembership) =>
          existingMembership.organizationId === membership.organizationId &&
          existingMembership.role === "ADMIN",
      ) &&
      !allData.users.some(
        (mockUser) =>
          mockUser.id !== existing.id &&
          membershipsFor(mockUser).some(
            (existingMembership) =>
              existingMembership.organizationId === membership.organizationId &&
              existingMembership.role === "ADMIN",
          ),
      )
    ) {
      throw new Error(
        "Asigna otro administrador antes de cambiar el rol del último administrador del centro.",
      );
    }

    if (
      allData.users.some(
        (mockUser) =>
          mockUser.id !== existing?.id &&
          membershipsFor(mockUser).some(
            (existingMembership) =>
              existingMembership.organizationId === membership.organizationId &&
              ((membership.role === "PACIENTE" &&
                existingMembership.patientId === membership.patientId) ||
                (membership.role === "PROFESIONAL" &&
                  existingMembership.professionalId ===
                    membership.professionalId)),
          ),
      )
    ) {
      throw new Error("La ficha ya está vinculada a otra cuenta.");
    }

    if (
      membership.role === "PACIENTE" &&
      !allData.patients.some(
        (patient) =>
          patient.organizationId === membership.organizationId &&
          patient.id === membership.patientId &&
          patient.email.toLowerCase() === email,
      )
    ) {
      throw new Error("Selecciona una ficha de paciente con el mismo correo.");
    }

    if (
      membership.role === "PROFESIONAL" &&
      !allData.professionals.some(
        (professional) =>
          professional.organizationId === membership.organizationId &&
          professional.id === membership.professionalId &&
          professional.email.toLowerCase() === email,
      )
    ) {
      throw new Error("Selecciona una ficha profesional con el mismo correo.");
    }

    const clean: Membership = {
      organizationId: membership.organizationId,

      role: membership.role,

      patientId:
        membership.role === "PACIENTE" ? membership.patientId : undefined,

      professionalId:
        membership.role === "PROFESIONAL"
          ? membership.professionalId
          : undefined,

      extraPermissions:
        membership.role === "RECEPCIONISTA" &&
        membership.extraPermissions?.includes("results.upload")
          ? ["results.upload"]
          : [],
    };

    let credential = {};

    if (!existing) {
      validatePassword(password ?? "", password ?? "");

      const passwordSalt = crypto.randomUUID();

      credential = {
        passwordSalt,

        passwordHash: await hashPassword(password!, passwordSalt),
      };
    }

    const memberships = [
      ...(existing
        ? membershipsFor(existing).filter(
            (existingMembership) =>
              existingMembership.organizationId !== clean.organizationId,
          )
        : []),

      clean,
    ];

    const next: User = {
      ...(existing ?? {
        id: uid("u"),

        name: name.trim(),

        email,

        role: clean.role,

        permissions: permissionsFor(clean.role),
      }),

      ...credential,

      memberships,

      organizationIds: memberships.map((item) => item.organizationId),
    };

    commit((current) => ({
      ...current,

      users: existing
        ? current.users.map((mockUser) =>
            mockUser.id === existing.id ? next : mockUser,
          )
        : [...current.users, next],
    }));

    toast.success("Acceso del centro guardado");
  };

  const addResultType = (name: string) => {
    requirePermission("results.types");

    if (
      !name.trim() ||
      data.resultTypes.some(
        (type) => type.name.toLowerCase() === name.trim().toLowerCase(),
      )
    ) {
      throw new Error("Ingresa un nombre de tipo nuevo.");
    }

    commit((current) => ({
      ...current,

      resultTypes: [
        ...current.resultTypes,

        {
          id: uid("rt"),

          organizationId: organization!.id,

          name: name.trim(),
        },
      ],
    }));
  };

  const addResult: ClinicContextValue["addResult"] = (input) => {
    requirePermission("results.upload");

    if (
      !data.patients.some((patient) => patient.id === input.patientId) ||
      !data.professionals.some(
        (professional) => professional.id === input.professionalId,
      ) ||
      !data.resultTypes.some((type) => type.id === input.typeId) ||
      (user?.role === "PROFESIONAL" &&
        input.professionalId !== user.professionalId)
    ) {
      throw new Error("Selecciona paciente, responsable y tipo del centro.");
    }

    if (
      input.appointmentId &&
      !data.appointments.some(
        (appointment) =>
          appointment.id === input.appointmentId &&
          appointment.patientId === input.patientId &&
          appointment.professionalId === input.professionalId,
      )
    ) {
      throw new Error("La atención no corresponde al paciente y profesional.");
    }

    if (
      !input.performedAt ||
      input.performedAt > dateFromToday() ||
      !input.filename ||
      !/^data:(application\/pdf|image\/png|image\/jpeg|text\/plain)[;,]/.test(
        input.content,
      ) ||
      input.content.length > 750000
    ) {
      throw new Error(
        "Revisa la fecha y el documento (PDF, PNG, JPEG o TXT; hasta 500 KB).",
      );
    }

    commit((current) => ({
      ...current,

      results: [
        ...current.results,

        {
          ...input,

          id: uid("r"),

          organizationId: organization!.id,

          createdBy: user!.id,

          status: "DRAFT",

          publishedAt: undefined,
        },
      ],
    }));

    toast.success("Borrador cargado. Pendiente de publicación profesional.");
  };

  const publishResult = (id: string) => {
    requirePermission("results.publish");

    if (
      !data.results.some(
        (result) =>
          result.id === id &&
          result.professionalId === user?.professionalId &&
          result.status === "DRAFT",
      )
    ) {
      throw new Error(
        "Solo el profesional responsable puede publicar este borrador.",
      );
    }

    commit((current) => ({
      ...current,

      results: current.results.map((result) =>
        result.id === id
          ? {
              ...result,

              status: "PUBLISHED",

              publishedAt: new Date().toISOString(),
            }
          : result,
      ),
    }));

    toast.success("Resultado publicado para el paciente");
  };

  const deleteResult = (id: string) => {
    requirePermission("results.publish");

    if (
      user?.role !== "PROFESIONAL" ||
      !data.results.some(
        (result) =>
          result.id === id && result.professionalId === user.professionalId,
      )
    ) {
      throw new Error(
        "Solo el profesional responsable puede eliminar este informe.",
      );
    }

    commit((current) => ({
      ...current,

      results: current.results.filter((result) => result.id !== id),
    }));

    toast.success("Informe eliminado");
  };

  const value = {
    data,
    availabilityLoad: organization && availabilityRequest?.organizationId === organization.id
      ? { status: availabilityRequest.status, error: availabilityRequest.error }
      : { status: "loading" as const },
    reloadAvailability,
    catalogLoad: organization && catalogRequest?.organizationId === organization.id
      ? { status: catalogRequest.status, error: catalogRequest.error }
      : { status: "loading" as const },
    reloadCatalog,

    user,

    organization,

    authLoading,
    publicCentersLoading,

    publicOrganizations,

    register,

    saveOrganization,

    saveProfessional,

    saveCatalog,

    assignAccess,

    addResultType,

    addResult,

    publishResult,

    deleteResult,

    login,

    logout,

    reset,

    slots,

    patientSlots,

    professionalsForService,

    createAppointment,

    changeStatus,

    reschedule,

    createPatient,

    updateProfile,
  };

  return (
    <ClinicContext.Provider value={value}>{children}</ClinicContext.Provider>
  );
}

export function useClinic() {
  const context = useContext(ClinicContext);

  if (!context) {
    throw new Error("useClinic debe usarse dentro de ClinicProvider");
  }

  return context;
}
