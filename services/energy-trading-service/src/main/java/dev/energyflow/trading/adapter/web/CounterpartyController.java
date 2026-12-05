package dev.energyflow.trading.adapter.web;

import dev.energyflow.trading.adapter.web.dto.CounterpartyDtos.ConsumerUnitResponse;
import dev.energyflow.trading.adapter.web.dto.CounterpartyDtos.CustomerDetail;
import dev.energyflow.trading.adapter.web.dto.CounterpartyDtos.CustomerResponse;
import dev.energyflow.trading.adapter.web.dto.CounterpartyDtos.SupplierResponse;
import dev.energyflow.trading.application.CounterpartyService;
import dev.energyflow.trading.domain.model.Submarket;
import dev.energyflow.trading.shared.security.CurrentUserProvider;
import dev.energyflow.trading.shared.web.PageRequests;
import dev.energyflow.trading.shared.web.PageResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.data.domain.Sort;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/energy")
@Tag(name = "Counterparties", description = "Customer projection, suppliers (generators) and consumer units")
public class CounterpartyController {

    private final CounterpartyService service;
    private final CurrentUserProvider users;

    public CounterpartyController(CounterpartyService service, CurrentUserProvider users) {
        this.service = service;
        this.users = users;
    }

    @GetMapping("/customers")
    public PageResponse<CustomerResponse> customers(@RequestParam(required = false) Submarket submarket,
                                                    @RequestParam(required = false) String q,
                                                    @RequestParam(defaultValue = "0") int page,
                                                    @RequestParam(defaultValue = "20") int size,
                                                    @RequestParam(required = false) String sort) {
        var p = PageRequests.of(page, size, sort, Map.of("legalName", "legalName", "submarket", "submarket"),
                Sort.by("legalName").and(Sort.by("id")));
        return PageResponse.of(service.customers(users.get(), submarket, q, p), CustomerResponse::of);
    }

    @GetMapping("/customers/{id}")
    public CustomerDetail customer(@PathVariable UUID id) {
        var user = users.get();
        return new CustomerDetail(CustomerResponse.of(service.customer(id, user)),
                service.unitsOf(id, user).stream().map(ConsumerUnitResponse::of).toList());
    }

    @GetMapping("/suppliers")
    public PageResponse<SupplierResponse> suppliers(@RequestParam(required = false) String q,
                                                    @RequestParam(defaultValue = "0") int page,
                                                    @RequestParam(defaultValue = "20") int size,
                                                    @RequestParam(required = false) String sort) {
        var p = PageRequests.of(page, size, sort, Map.of("name", "name", "submarket", "submarket"),
                Sort.by("name").and(Sort.by("id")));
        return PageResponse.of(service.suppliers(users.get(), q, p), SupplierResponse::of);
    }

    @GetMapping("/suppliers/{id}")
    public SupplierResponse supplier(@PathVariable UUID id) {
        return SupplierResponse.of(service.supplier(id, users.get()));
    }

    @PostMapping("/suppliers")
    public ResponseEntity<SupplierResponse> createSupplier(@Valid @RequestBody CounterpartyService.NewSupplier body) {
        var s = service.createSupplier(body, users.get());
        return ResponseEntity.created(URI.create("/api/v1/energy/suppliers/" + s.getId())).body(SupplierResponse.of(s));
    }

    @GetMapping("/consumer-units")
    public List<ConsumerUnitResponse> units(@RequestParam UUID customerId) {
        return service.unitsOf(customerId, users.get()).stream().map(ConsumerUnitResponse::of).toList();
    }

    @PostMapping("/consumer-units")
    public ResponseEntity<ConsumerUnitResponse> createUnit(@Valid @RequestBody CounterpartyService.NewConsumerUnit body) {
        var u = service.createUnit(body, users.get());
        return ResponseEntity.created(URI.create("/api/v1/energy/consumer-units/" + u.getId())).body(ConsumerUnitResponse.of(u));
    }
}
