package dev.energyflow.trading.adapter.web.dto;

import dev.energyflow.trading.adapter.persistence.ConsumerUnitEntity;
import dev.energyflow.trading.adapter.persistence.CustomerEntity;
import dev.energyflow.trading.adapter.persistence.SupplierEntity;
import dev.energyflow.trading.domain.model.Submarket;
import java.util.List;
import java.util.UUID;

public final class CounterpartyDtos {

    private CounterpartyDtos() {
    }

    public record CustomerResponse(UUID id, String legalName, String tradeName, String cnpj, String segment,
                                   Submarket submarket, String status) {
        public static CustomerResponse of(CustomerEntity c) {
            return new CustomerResponse(c.getId(), c.getLegalName(), c.getTradeName(), c.getCnpj(), c.getSegment(),
                    c.getSubmarket(), c.getStatus());
        }
    }

    public record CustomerDetail(CustomerResponse customer, List<ConsumerUnitResponse> consumerUnits) {
    }

    public record SupplierResponse(UUID id, String name, String cnpj, String energySource, Submarket submarket) {
        public static SupplierResponse of(SupplierEntity s) {
            return new SupplierResponse(s.getId(), s.getName(), s.getCnpj(), s.getEnergySource(), s.getSubmarket());
        }
    }

    public record ConsumerUnitResponse(UUID id, UUID customerId, String code, String distributor, Submarket submarket,
                                       String voltageClass, int contractedDemandKw) {
        public static ConsumerUnitResponse of(ConsumerUnitEntity u) {
            return new ConsumerUnitResponse(u.getId(), u.getCustomerId(), u.getCode(), u.getDistributor(),
                    u.getSubmarket(), u.getVoltageClass(), u.getContractedDemandKw());
        }
    }
}
