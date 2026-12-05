package dev.energyflow.trading.application;

import dev.energyflow.trading.adapter.persistence.ConsumerUnitEntity;
import dev.energyflow.trading.adapter.persistence.ConsumerUnitRepository;
import dev.energyflow.trading.adapter.persistence.CustomerEntity;
import dev.energyflow.trading.adapter.persistence.CustomerRepository;
import dev.energyflow.trading.adapter.persistence.SupplierEntity;
import dev.energyflow.trading.adapter.persistence.SupplierRepository;
import dev.energyflow.trading.domain.model.Submarket;
import dev.energyflow.trading.shared.error.ConflictException;
import dev.energyflow.trading.shared.error.NotFoundException;
import dev.energyflow.trading.shared.security.CurrentUser;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class CounterpartyService {

    public static final String CNPJ_PATTERN = "^\\d{2}\\.\\d{3}\\.\\d{3}/\\d{4}-\\d{2}$";

    private final CustomerRepository customers;
    private final SupplierRepository suppliers;
    private final ConsumerUnitRepository units;
    private final TimeProvider time;

    public CounterpartyService(CustomerRepository customers, SupplierRepository suppliers, ConsumerUnitRepository units,
                               TimeProvider time) {
        this.customers = customers;
        this.suppliers = suppliers;
        this.units = units;
        this.time = time;
    }

    @Transactional(readOnly = true)
    public Page<CustomerEntity> customers(CurrentUser user, Submarket submarket, String q, Pageable pageable) {
        return customers.search(user.orgId(), submarket, like(q), pageable);
    }

    @Transactional(readOnly = true)
    public CustomerEntity customer(UUID id, CurrentUser user) {
        return customers.findByIdAndOrgId(id, user.orgId()).orElseThrow(() -> new NotFoundException("Customer", id));
    }

    @Transactional(readOnly = true)
    public List<ConsumerUnitEntity> unitsOf(UUID customerId, CurrentUser user) {
        customer(customerId, user);
        return units.findByOrgIdAndCustomerIdOrderByCode(user.orgId(), customerId);
    }

    @Transactional(readOnly = true)
    public Page<SupplierEntity> suppliers(CurrentUser user, String q, Pageable pageable) {
        return suppliers.search(user.orgId(), like(q), pageable);
    }

    @Transactional(readOnly = true)
    public SupplierEntity supplier(UUID id, CurrentUser user) {
        return suppliers.findByIdAndOrgId(id, user.orgId()).orElseThrow(() -> new NotFoundException("Supplier", id));
    }

    @Transactional
    public SupplierEntity createSupplier(NewSupplier cmd, CurrentUser user) {
        return suppliers.save(new SupplierEntity(UUID.randomUUID(), user.orgId(), cmd.name(), cmd.cnpj(),
                cmd.energySource(), cmd.submarket(), time.now()));
    }

    @Transactional
    public ConsumerUnitEntity createUnit(NewConsumerUnit cmd, CurrentUser user) {
        CustomerEntity c = customer(cmd.customerId(), user);
        if (units.existsByOrgIdAndCode(user.orgId(), cmd.code())) {
            throw new ConflictException("Consumer unit code " + cmd.code() + " already exists");
        }
        return units.save(new ConsumerUnitEntity(UUID.randomUUID(), user.orgId(), c.getId(), cmd.code(), cmd.distributor(),
                c.getSubmarket(), cmd.voltageClass(), cmd.contractedDemandKw(), time.now()));
    }

    private static String like(String q) {
        return q == null || q.isBlank() ? null : "%" + q.trim().toLowerCase() + "%";
    }

    public record NewSupplier(@NotBlank @Size(max = 200) String name,
                              @NotBlank @Pattern(regexp = CNPJ_PATTERN, message = "must be a formatted CNPJ") String cnpj,
                              @NotBlank @Size(max = 30) String energySource,
                              @NotNull Submarket submarket) {
    }

    public record NewConsumerUnit(@NotNull UUID customerId, @NotBlank @Size(max = 40) String code,
                                  @NotBlank @Size(max = 80) String distributor,
                                  @NotBlank @Size(max = 10) String voltageClass,
                                  @NotNull @Min(1) @Max(1_000_000) Integer contractedDemandKw) {
    }
}
